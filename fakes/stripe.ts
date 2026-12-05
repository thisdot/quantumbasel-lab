import { createHmac } from "node:crypto";
import type { Clock } from "../src/clock.js";
import type { CheckoutInput, CheckoutResult, LabStripe } from "../src/lab-interfaces.js";
import type {
  CheckoutSession,
  Invoice,
  StripeCustomer,
  StripeEvent,
  Subscription,
  WebhookRequest,
  WebhookResponse,
} from "../src/stripe/types.js";

type Receiver = (request: WebhookRequest) => Promise<WebhookResponse>;
type Owned<T> = T & { account: string; livemode: boolean };

const DAY_SECONDS = 24 * 60 * 60;
const PERIOD_SECONDS = 30 * DAY_SECONDS;

/**
 * In-process stand-in for Stripe. Holds customers and subscriptions per
 * connected account and delivers signed webhooks the way Stripe does: at
 * least once, not necessarily in order, with the same event id on redelivery.
 */
export class FakeStripe implements LabStripe {
  readonly webhookSecret = "whsec_lab_endpoint_secret";

  private customers = new Map<string, Owned<StripeCustomer>>();
  private subscriptions = new Map<string, Owned<Subscription>>();
  private delivered: StripeEvent[] = [];
  private held: StripeEvent[] = [];
  private holding = false;
  private receiver?: Receiver;
  private ids = new Map<string, number>();

  constructor(private readonly clock: Clock) {}

  connect(receiver: Receiver): void {
    this.receiver = receiver;
  }

  // ---- API used by the app ---------------------------------------------------

  async retrieveCustomer(account: string, id: string): Promise<StripeCustomer | undefined> {
    const customer = this.customers.get(id);
    if (!customer || customer.account !== account) return undefined;
    return strip(customer);
  }

  async retrieveSubscription(account: string, id: string): Promise<Subscription | undefined> {
    const subscription = this.subscriptions.get(id);
    if (!subscription || subscription.account !== account) return undefined;
    return strip(subscription);
  }

  async listSubscriptions(account: string, customerId: string): Promise<Subscription[]> {
    return [...this.subscriptions.values()]
      .filter((s) => s.account === account && s.customer === customerId)
      .map(strip);
  }

  // ---- What merchants and their customers do (tests and scenarios) ----------

  async createCustomer(
    account: string,
    input: { email: string | null; name?: string; metadata?: Record<string, string>; livemode?: boolean },
  ): Promise<StripeCustomer> {
    const customer = this.newCustomer(account, input.email, input.name ?? null, input.livemode ?? true, input.metadata);
    await this.emit(customer, "customer.created", customer);
    return strip(customer);
  }

  async updateCustomer(
    id: string,
    changes: { email?: string; name?: string; metadata?: Record<string, string> },
  ): Promise<StripeEvent> {
    const customer = this.requireCustomer(id);
    const previous: Partial<StripeCustomer> = {};
    if (changes.email !== undefined) previous.email = customer.email;
    if (changes.name !== undefined) previous.name = customer.name;
    if (changes.metadata) previous.metadata = { ...customer.metadata };
    Object.assign(customer, {
      ...changes,
      metadata: { ...customer.metadata, ...changes.metadata },
    });
    return this.emit(customer, "customer.updated", customer, previous);
  }

  async deleteCustomer(id: string): Promise<void> {
    const customer = this.requireCustomer(id);
    this.customers.delete(id);
    await this.emit(customer, "customer.deleted", customer);
  }

  async checkout(account: string, input: CheckoutInput): Promise<CheckoutResult> {
    const livemode = input.livemode ?? true;
    let customer: Owned<StripeCustomer>;
    if (input.customer) {
      customer = this.requireCustomer(input.customer);
    } else {
      // Checkout creates a new customer for every guest, even for an email it has seen before.
      customer = this.newCustomer(account, input.email, input.name ?? null, livemode);
      await this.emit(customer, "customer.created", customer);
    }

    const currency = input.currency ?? "chf";
    let subscription: Owned<Subscription> | undefined;
    let amountTotal = input.amount ?? 4500;

    if (input.subscription) {
      const now = this.unix();
      const trialEnd = input.subscription.trialDays ? now + input.subscription.trialDays * DAY_SECONDS : null;
      amountTotal = trialEnd ? 0 : (input.amount ?? 2400);
      subscription = {
        id: this.id("sub"),
        object: "subscription",
        customer: customer.id,
        status: trialEnd ? "trialing" : "active",
        plan: { nickname: input.subscription.plan },
        cancel_at_period_end: false,
        current_period_end: trialEnd ?? now + PERIOD_SECONDS,
        trial_end: trialEnd,
        canceled_at: null,
        created: now,
        account,
        livemode: customer.livemode,
      };
      this.subscriptions.set(subscription.id, subscription);
      this.prices.set(subscription.id, input.amount ?? 2400);
      await this.emit(customer, "customer.subscription.created", subscription);
      await this.chargeInvoice(customer, subscription, amountTotal, currency, true);
    } else {
      await this.emitPaymentNoise(customer);
    }

    const session: CheckoutSession = {
      id: this.id("cs"),
      object: "checkout.session",
      mode: subscription ? "subscription" : "payment",
      status: "complete",
      customer: customer.id,
      customer_details: { email: input.email, name: input.name ?? null },
      consent: input.promotions === undefined ? null : { promotions: input.promotions },
      amount_total: amountTotal,
      currency,
      subscription: subscription?.id ?? null,
      created: this.unix(),
    };
    await this.emit(customer, "checkout.session.completed", session);

    return {
      session: structuredClone(session),
      customer: strip(customer),
      ...(subscription ? { subscription: strip(subscription) } : {}),
    };
  }

  async renewSubscription(id: string, options: { fails?: boolean } = {}): Promise<void> {
    const subscription = this.requireSubscription(id);
    if (subscription.status === "canceled") throw new Error(`${id} is canceled`);
    const customer = this.requireCustomer(subscription.customer);
    const amount = this.prices.get(id) ?? 2400;

    if (options.fails) {
      await this.chargeInvoice(customer, subscription, amount, "chf", false);
      if (subscription.status !== "past_due") await this.setStatus(subscription, "past_due");
      return;
    }
    await this.chargeInvoice(customer, subscription, amount, "chf", true);
    const previous: Partial<Subscription> = { current_period_end: subscription.current_period_end };
    subscription.current_period_end = this.unix() + PERIOD_SECONDS;
    if (subscription.status !== "active") {
      previous.status = subscription.status;
      subscription.status = "active";
    }
    await this.emit(customer, "customer.subscription.updated", subscription, previous);
  }

  async cancelSubscription(id: string, options: { atPeriodEnd?: boolean } = {}): Promise<void> {
    const subscription = this.requireSubscription(id);
    const customer = this.requireCustomer(subscription.customer);
    if (options.atPeriodEnd) {
      subscription.cancel_at_period_end = true;
      await this.emit(customer, "customer.subscription.updated", subscription, { cancel_at_period_end: false });
      return;
    }
    subscription.status = "canceled";
    subscription.canceled_at = this.unix();
    await this.emit(customer, "customer.subscription.deleted", subscription);
  }

  async endPeriod(id: string): Promise<void> {
    const subscription = this.requireSubscription(id);
    if (subscription.cancel_at_period_end) return this.cancelSubscription(id);
    return this.renewSubscription(id);
  }

  async pauseSubscription(id: string): Promise<void> {
    const subscription = this.requireSubscription(id);
    const customer = this.requireCustomer(subscription.customer);
    const previous = { status: subscription.status };
    subscription.status = "paused";
    await this.emit(customer, "customer.subscription.paused", subscription);
    await this.emit(customer, "customer.subscription.updated", subscription, previous);
  }

  async resumeSubscription(id: string): Promise<void> {
    const subscription = this.requireSubscription(id);
    const customer = this.requireCustomer(subscription.customer);
    const previous = { status: subscription.status };
    subscription.status = "active";
    await this.emit(customer, "customer.subscription.resumed", subscription);
    await this.emit(customer, "customer.subscription.updated", subscription, previous);
  }

  /** Events the app doesn't care about but receives anyway: payments, balance changes and so on. */
  async emitNoise(account: string, type = "charge.succeeded", count = 1): Promise<void> {
    for (let i = 0; i < count; i++) {
      const prefix = type.split(".")[0] ?? "obj";
      await this.emitRaw(account, true, type, { id: this.id(prefix.slice(0, 3)), object: prefix });
    }
  }

  // ---- Delivery -----------------------------------------------------------------

  /** Deliver an earlier event again, as Stripe does on retry or during an incident. */
  async redeliver(eventId: string): Promise<WebhookResponse> {
    const event = this.delivered.find((e) => e.id === eventId) ?? this.held.find((e) => e.id === eventId);
    if (!event) throw new Error(`No event ${eventId}`);
    return this.deliver(event);
  }

  holdWebhooks(): void {
    this.holding = true;
  }

  async releaseWebhooks(order: "created" | "reverse" = "created"): Promise<void> {
    this.holding = false;
    const events = order === "reverse" ? [...this.held].reverse() : [...this.held];
    this.held = [];
    for (const event of events) await this.deliver(event);
  }

  deliveredEvents(): ReadonlyArray<StripeEvent> {
    return this.delivered;
  }

  // ---- Internals ---------------------------------------------------------------------

  private prices = new Map<string, number>();

  private newCustomer(
    account: string,
    email: string | null,
    name: string | null,
    livemode: boolean,
    metadata: Record<string, string> = {},
  ): Owned<StripeCustomer> {
    const customer: Owned<StripeCustomer> = {
      id: this.id("cus"),
      object: "customer",
      email,
      name,
      created: this.unix(),
      metadata: { ...metadata },
      account,
      livemode,
    };
    this.customers.set(customer.id, customer);
    return customer;
  }

  private async chargeInvoice(
    customer: Owned<StripeCustomer>,
    subscription: Owned<Subscription>,
    amount: number,
    currency: string,
    succeeds: boolean,
  ): Promise<void> {
    const now = this.unix();
    const invoice: Invoice = {
      id: this.id("in"),
      object: "invoice",
      customer: customer.id,
      customer_email: customer.email,
      subscription: subscription.id,
      status: "open",
      amount_due: amount,
      amount_paid: 0,
      currency,
      attempt_count: 0,
      status_transitions: { paid_at: null },
      created: now,
    };
    await this.emit(customer, "invoice.created", invoice);
    await this.emit(customer, "invoice.finalized", invoice);
    invoice.attempt_count = 1;
    if (amount > 0) await this.emitPaymentNoise(customer, succeeds);
    if (succeeds) {
      invoice.status = "paid";
      invoice.amount_paid = amount;
      invoice.status_transitions = { paid_at: now };
      await this.emit(customer, "invoice.payment_succeeded", invoice);
      await this.emit(customer, "invoice.paid", invoice);
    } else {
      await this.emit(customer, "invoice.payment_failed", invoice);
    }
  }

  private async emitPaymentNoise(customer: Owned<StripeCustomer>, succeeds = true): Promise<void> {
    const pi = { id: this.id("pi"), object: "payment_intent", customer: customer.id };
    await this.emit(customer, "payment_intent.created", pi);
    if (succeeds) {
      await this.emit(customer, "payment_intent.succeeded", pi);
      await this.emit(customer, "charge.succeeded", { id: this.id("ch"), object: "charge", customer: customer.id });
    } else {
      await this.emit(customer, "payment_intent.payment_failed", pi);
      await this.emit(customer, "charge.failed", { id: this.id("ch"), object: "charge", customer: customer.id });
    }
  }

  private async setStatus(subscription: Owned<Subscription>, status: Subscription["status"]): Promise<void> {
    const customer = this.requireCustomer(subscription.customer);
    const previous = { status: subscription.status };
    subscription.status = status;
    await this.emit(customer, "customer.subscription.updated", subscription, previous);
  }

  private emit(
    owner: { account: string; livemode: boolean },
    type: string,
    object: unknown,
    previous?: unknown,
  ): Promise<StripeEvent> {
    return this.emitRaw(owner.account, owner.livemode, type, object, previous);
  }

  private async emitRaw(
    account: string,
    livemode: boolean,
    type: string,
    object: unknown,
    previous?: unknown,
  ): Promise<StripeEvent> {
    const { account: _account, livemode: _livemode, ...data } = object as Record<string, unknown>;
    const event: StripeEvent = {
      id: this.id("evt"),
      object: "event",
      type,
      created: this.unix(),
      account,
      livemode,
      data: {
        object: structuredClone(data),
        ...(previous ? { previous_attributes: structuredClone(previous) } : {}),
      },
    };
    if (this.holding) this.held.push(event);
    else await this.deliver(event);
    return event;
  }

  private async deliver(event: StripeEvent): Promise<WebhookResponse> {
    this.delivered.push(event);
    if (!this.receiver) return { status: 0, body: "no receiver connected" };
    const body = JSON.stringify(event);
    const t = this.unix();
    const v1 = createHmac("sha256", this.webhookSecret).update(`${t}.${body}`).digest("hex");
    return this.receiver({
      headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` },
      body,
    });
  }

  private requireCustomer(id: string) {
    const customer = this.customers.get(id);
    if (!customer) throw new Error(`No customer ${id}`);
    return customer;
  }

  private requireSubscription(id: string) {
    const subscription = this.subscriptions.get(id);
    if (!subscription) throw new Error(`No subscription ${id}`);
    return subscription;
  }

  private id(prefix: string): string {
    const n = (this.ids.get(prefix) ?? 0) + 1;
    this.ids.set(prefix, n);
    return `${prefix}_${String(n).padStart(6, "0")}`;
  }

  private unix(): number {
    return Math.floor(this.clock.now() / 1000);
  }
}

function strip<T extends object>(owned: T & { account: string; livemode: boolean }): T {
  const { account: _account, livemode: _livemode, ...rest } = owned;
  return structuredClone(rest) as unknown as T;
}
