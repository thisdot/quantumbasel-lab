/**
 * The commands that change the lab: each one is a step, recorded in the
 * session and replayed in order to rebuild it.
 */
import type { LabEnvironment } from "../lab-environment.js";
import type { PromotionsConsent } from "../stripe/types.js";
import { Flags, UsageError, parseArgs, parseDuration } from "./args.js";
import { audienceMerchant, merchant } from "./merchants.js";

/** State the lab doesn't expose, carried from step to step while replaying. */
export interface StepContext {
  env: LabEnvironment;
  /** This step's number, from 1. */
  step: number;
  webhooksHeld: boolean;
  mailchimpOutage: boolean;
  /**
   * Customers and subscriptions the steps created, newest last. Kept here
   * rather than read from delivered events, because held webhooks aren't
   * delivered yet.
   */
  customers: Array<{ id: string; account: string; email: string | null }>;
  subscriptions: Array<{ id: string; account: string }>;
}

export function newStepContext(env: LabEnvironment): StepContext {
  return { env, step: 0, webhooksHeld: false, mailchimpOutage: false, customers: [], subscriptions: [] };
}

export interface StepOutcome {
  /** What the step did, in a sentence. */
  summary: string;
  /** Ids and values the step produced, for the next commands. */
  result?: Record<string, unknown>;
  /** People the step named, so their members are shown after it. */
  named?: Array<{ account: string; email: string }>;
}

/** Stripe event types `trigger` can produce, and what it does to produce each. */
export const TRIGGERS: Record<string, string> = {
  "customer.created": "A merchant adds a customer (Dashboard, API or import). --email, --name, --metadata key=value, --test-mode.",
  "customer.updated": "A merchant changes a customer. --customer (default: the latest), --email, --name, --metadata key=value.",
  "customer.deleted": "A merchant deletes a customer. --customer (default: the latest).",
  "checkout.session.completed":
    "A buyer completes Checkout (5 events). --email, --name, --promotions opt_in|opt_out|not-collected, --customer to pay as an existing customer, --amount, --currency, --test-mode.",
  "customer.subscription.created":
    "A buyer starts a subscription through Checkout (9 events). Same flags as checkout.session.completed, plus --plan and --trial-days.",
  "invoice.paid": "The next period starts and the renewal is paid (or a trial converts). --subscription (default: the latest).",
  "invoice.payment_failed": "The next period starts and the card is declined. --subscription (default: the latest).",
  "customer.subscription.updated": "The customer cancels at period end; the subscription stays active until then. --subscription.",
  "customer.subscription.deleted":
    "The customer cancels now. With --at-period-end, the current period ends instead, ending a subscription already set to cancel at period end. --subscription.",
  "customer.subscription.paused": "Collection is paused. --subscription.",
  "customer.subscription.resumed": "Collection resumes. --subscription.",
  noise: "Events the app doesn't use. --type (default charge.succeeded), --count (default 1).",
};

export const STEP_COMMANDS = new Set([
  "trigger",
  "redeliver",
  "hold-webhooks",
  "release-webhooks",
  "advance",
  "mailchimp",
  "workflow",
]);

function latestCustomer(ctx: StepContext): string {
  const id = ctx.customers.at(-1)?.id;
  if (!id) throw new UsageError("No customer yet. Pass --customer cus_… or create one first.");
  return id;
}

function latestSubscription(ctx: StepContext): string {
  const id = ctx.subscriptions.at(-1)?.id;
  if (!id) throw new UsageError("No subscription yet. Pass --subscription sub_… or trigger customer.subscription.created first.");
  return id;
}

/** The account a customer or subscription belongs to. */
function accountOf(ctx: StepContext, id: string): string {
  const known = ctx.customers.find((c) => c.id === id) ?? ctx.subscriptions.find((s) => s.id === id);
  if (known) return known.account;
  throw new UsageError(`${id} wasn't created in this session.`);
}

function emailOf(ctx: StepContext, customerId: string): string | undefined {
  return ctx.customers.find((c) => c.id === customerId)?.email ?? undefined;
}

function metadata(flags: Flags): Record<string, string> | undefined {
  const raw = flags.string("metadata");
  if (raw === undefined) return undefined;
  const result: Record<string, string> = {};
  for (const pair of raw.split(",")) {
    const eq = pair.indexOf("=");
    if (eq < 1) throw new UsageError(`--metadata takes key=value pairs separated by commas, got "${raw}".`);
    result[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return result;
}

/** --email: a given address, "none" for a customer without one, or a generated one. */
function email(flags: Flags, ctx: StepContext): string | null {
  const value = flags.string("email");
  if (value === undefined) return `explorer${ctx.step}@example.ch`;
  if (value === "none") return null;
  return value;
}

async function trigger(ctx: StepContext, type: string | undefined, flags: Flags): Promise<StepOutcome> {
  const { env } = ctx;
  if (!type) throw new UsageError(`trigger needs an event type: ${Object.keys(TRIGGERS).join(", ")}.`);
  const who = merchant(flags.string("merchant"));
  const account = who.connection.stripeAccount;
  const livemode = !flags.switch("test-mode");

  switch (type) {
    case "customer.created": {
      const address = email(flags, ctx);
      const name = flags.string("name");
      const customer = await env.stripe.createCustomer(account, {
        email: address,
        ...(name !== undefined ? { name } : {}),
        ...(metadata(flags) ? { metadata: metadata(flags)! } : {}),
        livemode,
      });
      ctx.customers.push({ id: customer.id, account, email: address });
      return {
        summary: `Created customer ${customer.id} (${address ?? "no email"}) at ${who.name}.`,
        result: { customer: customer.id, email: address },
        ...(address ? { named: [{ account, email: address }] } : {}),
      };
    }
    case "customer.updated": {
      const id = flags.string("customer") ?? latestCustomer(ctx);
      const owner = accountOf(ctx, id);
      const changes: { email?: string; name?: string; metadata?: Record<string, string> } = {};
      const newEmail = flags.string("email");
      const name = flags.string("name");
      const meta = metadata(flags);
      if (newEmail !== undefined) changes.email = newEmail;
      if (name !== undefined) changes.name = name;
      if (meta) changes.metadata = meta;
      if (!Object.keys(changes).length) throw new UsageError("customer.updated needs at least one of --email, --name, --metadata.");
      const before = emailOf(ctx, id);
      const event = await env.stripe.updateCustomer(id, changes);
      const record = ctx.customers.find((c) => c.id === id);
      if (record && newEmail !== undefined) record.email = newEmail;
      return {
        summary: `Updated customer ${id}: ${Object.keys(changes).join(", ")}.`,
        result: { customer: id, event: event.id },
        named: [before, newEmail].filter((e): e is string => !!e).map((e) => ({ account: owner, email: e })),
      };
    }
    case "customer.deleted": {
      const id = flags.string("customer") ?? latestCustomer(ctx);
      const address = emailOf(ctx, id);
      const owner = accountOf(ctx, id);
      await env.stripe.deleteCustomer(id);
      return {
        summary: `Deleted customer ${id}.`,
        result: { customer: id },
        ...(address ? { named: [{ account: owner, email: address }] } : {}),
      };
    }
    case "checkout.session.completed":
    case "customer.subscription.created": {
      const address = flags.string("email") ?? `buyer${ctx.step}@example.ch`;
      if (address === "none") throw new UsageError("Checkout always has the buyer's email. --email none only works for customer.created.");
      const name = flags.string("name");
      const consent = flags.choice("promotions", ["opt_in", "opt_out", "not-collected"] as const);
      const customer = flags.string("customer");
      const amount = flags.integer("amount");
      const currency = flags.string("currency");
      const plan = flags.string("plan");
      const trialDays = flags.integer("trial-days");
      const subscription = type === "customer.subscription.created" || plan !== undefined || trialDays !== undefined;
      const promotions: PromotionsConsent | undefined = consent === "not-collected" || consent === undefined ? undefined : consent;
      const result = await env.stripe.checkout(account, {
        email: address,
        ...(name !== undefined ? { name } : {}),
        ...(customer !== undefined ? { customer } : {}),
        ...(promotions !== undefined ? { promotions } : {}),
        ...(amount !== undefined ? { amount } : {}),
        ...(currency !== undefined ? { currency } : {}),
        ...(subscription ? { subscription: { plan: plan ?? "Monthly plan", ...(trialDays !== undefined ? { trialDays } : {}) } } : {}),
        livemode,
      });
      if (!ctx.customers.some((c) => c.id === result.customer.id)) ctx.customers.push({ id: result.customer.id, account, email: result.customer.email });
      if (result.subscription) ctx.subscriptions.push({ id: result.subscription.id, account });
      return {
        summary: `${address} completed Checkout at ${who.name}${subscription ? " for a subscription" : ""}, promotions: ${promotions ?? "not collected"}.`,
        result: {
          session: result.session.id,
          customer: result.customer.id,
          ...(result.subscription ? { subscription: result.subscription.id, status: result.subscription.status } : {}),
        },
        named: [{ account, email: address }],
      };
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      const id = flags.string("subscription") ?? latestSubscription(ctx);
      await env.stripe.renewSubscription(id, { fails: type === "invoice.payment_failed" });
      return { summary: `Renewed ${id}${type === "invoice.payment_failed" ? "; the card was declined" : ""}.`, result: { subscription: id } };
    }
    case "customer.subscription.updated": {
      const id = flags.string("subscription") ?? latestSubscription(ctx);
      await env.stripe.cancelSubscription(id, { atPeriodEnd: true });
      return { summary: `${id} set to cancel at period end.`, result: { subscription: id } };
    }
    case "customer.subscription.deleted": {
      const id = flags.string("subscription") ?? latestSubscription(ctx);
      if (flags.switch("at-period-end")) {
        await env.stripe.endPeriod(id);
        return { summary: `The current period of ${id} ended.`, result: { subscription: id } };
      }
      await env.stripe.cancelSubscription(id);
      return { summary: `${id} canceled now.`, result: { subscription: id } };
    }
    case "customer.subscription.paused": {
      const id = flags.string("subscription") ?? latestSubscription(ctx);
      await env.stripe.pauseSubscription(id);
      return { summary: `${id} paused.`, result: { subscription: id } };
    }
    case "customer.subscription.resumed": {
      const id = flags.string("subscription") ?? latestSubscription(ctx);
      await env.stripe.resumeSubscription(id);
      return { summary: `${id} resumed.`, result: { subscription: id } };
    }
    case "noise": {
      const eventType = flags.string("type") ?? "charge.succeeded";
      const count = flags.integer("count", 1) ?? 1;
      if (count > 1000) throw new UsageError("--count is at most 1000 per step; take several steps for more.");
      await env.stripe.emitNoise(account, eventType, count);
      return { summary: `Sent ${count} ${eventType} event${count === 1 ? "" : "s"} for ${who.name}.` };
    }
    default:
      throw new UsageError(`Can't trigger "${type}". Choose one of: ${Object.keys(TRIGGERS).join(", ")}.`);
  }
}

async function mailchimpStep(ctx: StepContext, action: string | undefined, flags: Flags): Promise<StepOutcome> {
  const { env } = ctx;
  switch (action) {
    case "fail": {
      const count = flags.integer("count", 1) ?? 1;
      const status = flags.integer("status", 400) ?? 429;
      env.mailchimp.failNext(count, status);
      return { summary: `The next ${count} Mailchimp request${count === 1 ? "" : "s"} will fail with ${status}.` };
    }
    case "outage": {
      const status = flags.integer("status", 400) ?? 503;
      env.mailchimp.startOutage(status);
      ctx.mailchimpOutage = true;
      return { summary: `Mailchimp is down: every request fails with ${status} until "mailchimp recover".` };
    }
    case "recover":
      env.mailchimp.recover();
      ctx.mailchimpOutage = false;
      return { summary: "Mailchimp is back." };
    case "unsubscribe":
    case "confirm-opt-in": {
      const who = audienceMerchant(flags.string("merchant"));
      const address = flags.required("email", "the member's email");
      if (action === "unsubscribe") env.mailchimp.unsubscribe(who.connection.mailchimpListId, address);
      else env.mailchimp.confirmOptIn(who.connection.mailchimpListId, address);
      return {
        summary: `${address} ${action === "unsubscribe" ? "clicked unsubscribe in a campaign" : "confirmed their opt-in"} (${who.name}).`,
        named: [{ account: who.connection.stripeAccount, email: address }],
      };
    }
    case "send-campaign": {
      const who = audienceMerchant(flags.string("merchant"));
      const subject = flags.string("subject") ?? "Newsletter";
      const recipients = env.mailchimp.sendCampaign(who.connection.mailchimpListId, subject);
      return {
        summary: `${who.name} sent "${subject}" to ${recipients.length} member${recipients.length === 1 ? "" : "s"}.`,
        result: { recipients },
      };
    }
    default:
      throw new UsageError("mailchimp needs an action: fail, outage, recover, unsubscribe, confirm-opt-in, send-campaign.");
  }
}

async function workflowStep(ctx: StepContext, action: string | undefined, flags: Flags): Promise<StepOutcome> {
  if (action !== "add-tags") throw new UsageError("workflow needs an action: add-tags.");
  const customer = flags.string("customer") ?? latestCustomer(ctx);
  const tags = flags.required("tags", "comma-separated tags");
  const runId = flags.string("run-id") ?? `wfrun_${String(ctx.step).padStart(4, "0")}`;
  const account = flags.string("merchant") !== undefined ? merchant(flags.string("merchant")).connection.stripeAccount : accountOf(ctx, customer);
  const response = await ctx.env.app.workflowActions.add_tags({ run_id: runId, account, customer_id: customer, input: { tags } });
  const address = emailOf(ctx, customer);
  return {
    summary: `Workflow step ${runId} "Add Mailchimp tags" (${tags}) for ${customer}: ${response.status}.`,
    result: { runId, response },
    ...(address ? { named: [{ account, email: address }] } : {}),
  };
}

/** Flags each step command accepts, so a typo fails before the lab changes. */
const STEP_FLAGS: Record<string, string[]> = {
  trigger: ["merchant", "test-mode", "email", "name", "metadata", "customer", "promotions", "amount", "currency", "plan", "trial-days", "subscription", "at-period-end", "type", "count"],
  redeliver: [],
  "hold-webhooks": [],
  "release-webhooks": ["reverse"],
  advance: [],
  mailchimp: ["count", "status", "merchant", "email", "subject"],
  workflow: ["customer", "tags", "run-id", "merchant"],
};

const TAKES_ARGUMENT = new Set(["trigger", "redeliver", "advance", "mailchimp", "workflow"]);

/** Runs one step command. Throws UsageError for a malformed command, before it changes anything. */
export async function runStep(ctx: StepContext, argv: readonly string[]): Promise<StepOutcome> {
  const parsed = parseArgs(argv);
  const flags = new Flags(parsed);
  const [command, ...args] = parsed.positionals;
  const allowed = command !== undefined ? STEP_FLAGS[command] : undefined;
  if (allowed) {
    const unknown = [...parsed.flags.keys()].filter((name) => name !== "session" && name !== "json" && !allowed.includes(name));
    if (unknown.length) throw new UsageError(`${command} doesn't take ${unknown.map((n) => `--${n}`).join(", ")}.`);
    const expected = TAKES_ARGUMENT.has(command!) ? 1 : 0;
    if (args.length > expected) throw new UsageError(`Unexpected "${args.slice(expected).join(" ")}". Quote values that contain spaces.`);
  }
  const run = await prepare(ctx, command, args[0], flags);
  return run();
}

async function prepare(ctx: StepContext, command: string | undefined, arg: string | undefined, flags: Flags): Promise<() => Promise<StepOutcome>> {
  const { env } = ctx;
  switch (command) {
    case "trigger": {
      if (!arg || !(arg in TRIGGERS)) {
        throw new UsageError(`Can't trigger "${arg ?? ""}". Choose one of: ${Object.keys(TRIGGERS).join(", ")}.`);
      }
      return () => trigger(ctx, arg, flags);
    }
    case "redeliver": {
      if (!arg) throw new UsageError("redeliver needs an event id (evt_…). `events` lists them.");
      return async () => {
        const response = await env.stripe.redeliver(arg);
        return { summary: `Stripe delivered ${arg} again; the app answered ${response.status}.`, result: { response } };
      };
    }
    case "hold-webhooks":
      return async () => {
        env.stripe.holdWebhooks();
        ctx.webhooksHeld = true;
        return { summary: 'Stripe now holds webhooks until "release-webhooks".' };
      };
    case "release-webhooks": {
      const reverse = flags.switch("reverse");
      return async () => {
        await env.stripe.releaseWebhooks(reverse ? "reverse" : "created");
        ctx.webhooksHeld = false;
        return { summary: `Stripe delivered the held webhooks${reverse ? " in reverse order" : " in the order they were created"}.` };
      };
    }
    case "advance": {
      if (!arg) throw new UsageError("advance needs a duration: 30s, 10m, 2h or 3d.");
      const ms = parseDuration(arg);
      return async () => {
        await env.advance(ms);
        return { summary: `Time moved forward ${arg}; scheduled jobs ran every minute.` };
      };
    }
    case "mailchimp":
      return () => mailchimpStep(ctx, arg, flags);
    case "workflow":
      return () => workflowStep(ctx, arg, flags);
    default:
      throw new UsageError(`Unknown command "${command ?? ""}". Run "npm run explore help".`);
  }
}
