/**
 * The week of 1-8 December 2026 in production, replayed through the real app
 * on the lab's fake Stripe, Mailchimp and clock. Used by generate-ops-data.ts
 * to write ops/logs/2026-12-0*.jsonl and the matching rows of
 * ops/metrics/daily.csv. Maintainers only.
 *
 * Everything is seeded, so a rerun writes the same files as long as the app's
 * behavior doesn't change. What happened each day (the story the support
 * tickets and the on-call notes in ops/ tell) is in the comments of `days`.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { MINUTE, HOUR } from "../src/clock.js";
import { BIKES, COFFEE, PHARMACY, createLabEnvironment, type LabEnvironment } from "../src/lab-environment.js";
import type { PromotionsConsent } from "../src/stripe/types.js";

const DAY = 24 * HOUR;
const WARMUP_START = Date.parse("2026-11-30T20:00:00Z");
const WEEK_START = Date.parse("2026-12-01T00:00:00Z");
const WEEK_END = Date.parse("2026-12-09T00:00:00Z");
/** A merchant that disconnected the app on 6 Dec; its Stripe account still sends us webhooks. */
const DISCONNECTED = "acct_alpenrose_bakery";

// Deterministic randomness.
let seed = 20261201;
function rand(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const chance = (p: number) => rand() < p;
const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

const first = [
  "Anna", "Luca", "Sophie", "Noah", "Mia", "Leon", "Lina", "Elias", "Emma", "Jonas", "Laura", "David",
  "Chiara", "Matteo", "Léa", "Nicolas", "Sara", "Marco", "Julia", "Fabian", "Nina", "Simon", "Lea",
  "Tim", "Alessia", "Samuel", "Céline", "Raphael", "Elena", "Yannick", "Selin", "Arben", "Marta",
  "Patrick", "Ursula", "Beat", "Ruth", "Hans", "Vreni", "Thomas",
];
const last = [
  "Meier", "Rossi", "Keller", "Weber", "Schmid", "Huber", "Fischer", "Brunner", "Baumann", "Graf",
  "Frei", "Moser", "Müller", "Steiner", "Gerber", "Bianchi", "Favre", "Bonvin", "Zimmermann", "Wyss",
  "Hofmann", "Lehmann", "Kaufmann", "Bachmann", "Roth", "Marti", "Gashi", "Yilmaz", "Ferrari", "Studer",
];
const domains = ["example.ch", "example.ch", "example.ch", "example.de", "example.ch", "example.fr", "example.it"];

let personSeq = 0;
function newPerson() {
  const f = pick(first);
  const l = pick(last);
  personSeq += 1;
  const local = `${f}.${l}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ü/g, "ue");
  return { name: `${f} ${l}`, email: `${local}${personSeq}@${pick(domains)}` };
}

interface Known {
  id: string;
  name: string;
  email: string;
}

/** UTC hour weights for Swiss shoppers (CET = UTC+1): morning and evening peaks. */
const hourWeights = [0.2, 0.1, 0.1, 0.1, 0.3, 1, 2.5, 4, 4.5, 4, 3.5, 4, 4.5, 3.5, 3, 3, 3.5, 4.5, 5, 5, 4, 2.5, 1, 0.5];
const hourTotal = hourWeights.reduce((a, b) => a + b, 0);
function minuteOfDay(): number {
  let r = rand() * hourTotal;
  for (let h = 0; h < 24; h++) {
    r -= hourWeights[h]!;
    if (r <= 0) return h * 60 + between(0, 59);
  }
  return 12 * 60;
}

type Action = { at: number; run: () => Promise<void> };

export interface WeekResult {
  /** Metric counters for each UTC day, keyed by YYYY-MM-DD. */
  days: Map<string, Record<string, number>>;
  /** Facts for the hand-written ops files, printed by the generator. */
  facts: string[];
}

export async function runWeek(metricKeys: string[]): Promise<WeekResult> {
  const tmpLog = "var/ops-week/app.log.jsonl";
  rmSync("var/ops-week", { recursive: true, force: true });
  const env = createLabEnvironment({
    start: new Date(WARMUP_START),
    logFile: tmpLog,
    mailchimp: { requestsPerMinute: 60 },
  });
  const facts: string[] = [];

  const customers = new Map<string, Known[]>([
    [COFFEE.stripeAccount, []],
    [BIKES.stripeAccount, []],
    [PHARMACY.stripeAccount, []],
  ]);
  const club: { subId: string; email: string; customerId: string }[] = [];

  async function buy(
    account: string,
    opts: { promotions?: PromotionsConsent; amount?: number; returning?: boolean; subscription?: { plan: string; trialDays?: number }; livemode?: boolean; person?: { name: string; email: string } } = {},
  ) {
    const pool = customers.get(account)!;
    const existing = opts.returning && pool.length > 0 ? pick(pool) : undefined;
    const p = opts.person ?? existing ?? newPerson();
    const result = await env.stripe.checkout(account, {
      name: p.name,
      email: p.email,
      customer: existing?.id,
      promotions: opts.promotions,
      amount: opts.amount,
      subscription: opts.subscription,
      livemode: opts.livemode,
    });
    if (!existing && !opts.person && opts.livemode !== false) pool.push({ id: result.customer.id, name: p.name, email: p.email });
    if (result.subscription) club.push({ subId: result.subscription.id, email: p.email, customerId: result.customer.id });
    return result;
  }

  const consent = (pIn: number, pOut: number): PromotionsConsent | undefined => {
    const r = rand();
    if (r < pIn) return "opt_in";
    if (r < pIn + pOut) return "opt_out";
    return undefined;
  };

  // ---- Warm-up (30 Nov, evening; its logs are discarded): existing customers and the espresso club.
  for (let i = 0; i < 140; i++) {
    await buy(COFFEE.stripeAccount, { promotions: "opt_in", amount: 3900, subscription: { plan: "Espresso club, monthly" } });
    if (i % 20 === 19) await env.advance(MINUTE);
  }
  for (let i = 0; i < 60; i++) await buy(COFFEE.stripeAccount, { promotions: consent(0.5, 0.5) ?? "opt_out" });
  for (let i = 0; i < 40; i++) await buy(BIKES.stripeAccount, { promotions: "opt_in", amount: between(40, 400) * 1000 });
  for (let i = 0; i < 40; i++) await buy(PHARMACY.stripeAccount, { promotions: consent(0.35, 0.65) });
  await env.advance(WEEK_START - env.clock.now());

  const snapshots: Record<string, number>[] = [snapshot(env, metricKeys)];
  const actions: Action[] = [];
  const at = (day: number, hhmm: string, run: () => Promise<void>) => {
    const [h, m] = hhmm.split(":").map(Number);
    actions.push({ at: WEEK_START + day * DAY + (h! * 60 + m!) * MINUTE, run });
  };
  const atMinute = (day: number, minute: number, run: () => Promise<void>) =>
    actions.push({ at: WEEK_START + day * DAY + minute * MINUTE, run });

  // ---- Everyday traffic. Day 0 = Tue 1 Dec, day 7 = Tue 8 Dec.
  for (let day = 0; day < 8; day++) {
    const weekday = new Date(WEEK_START + day * DAY).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    const coffee = weekend ? between(30, 40) : between(48, 62);
    const bikes = weekend ? between(24, 34) : between(12, 20);
    const pharmacy = weekday === 0 ? between(6, 10) : weekend ? between(12, 16) : between(26, 36);

    for (let i = 0; i < coffee; i++)
      atMinute(day, minuteOfDay(), async () => {
        await buy(COFFEE.stripeAccount, { promotions: consent(0.45, 0.55), amount: between(18, 85) * 100, returning: chance(0.3) });
      });
    for (let i = 0; i < between(2, 5); i++)
      atMinute(day, minuteOfDay(), async () => {
        await buy(COFFEE.stripeAccount, {
          promotions: "opt_in",
          amount: 3900,
          subscription: { plan: "Espresso club, monthly", trialDays: chance(0.5) ? 14 : undefined },
        });
      });
    for (let i = 0; i < bikes; i++)
      atMinute(day, minuteOfDay(), async () => {
        await buy(BIKES.stripeAccount, { promotions: consent(0.5, 0.5), amount: pick([4900, 12900, 34900, 89000, 189000, 329000]), returning: chance(0.15) });
      });
    for (let i = 0; i < pharmacy; i++)
      atMinute(day, minuteOfDay(), async () => {
        await buy(PHARMACY.stripeAccount, { promotions: consent(0.3, 0.6), amount: between(9, 120) * 100, returning: chance(0.35) });
      });
    // Merchants edit customers in the Dashboard (loyalty tier, shipping notes).
    for (let i = 0; i < between(1, 3); i++)
      atMinute(day, minuteOfDay(), async () => {
        const c = pick(customers.get(pick([COFFEE.stripeAccount, BIKES.stripeAccount, PHARMACY.stripeAccount]))!);
        await env.stripe.updateCustomer(c.id, { metadata: { tier: pick(["bronze", "silver", "gold"]) } });
      });
    // Refunds and payouts the app doesn't use.
    at(day, "02:00", () => env.stripe.emitNoise(COFFEE.stripeAccount, "payout.paid", 1));
    at(day, "02:00", () => env.stripe.emitNoise(BIKES.stripeAccount, "payout.paid", 1));
    at(day, "02:00", () => env.stripe.emitNoise(PHARMACY.stripeAccount, "payout.paid", 1));
    atMinute(day, minuteOfDay(), () => env.stripe.emitNoise(pick([COFFEE.stripeAccount, BIKES.stripeAccount]), "charge.refunded", between(1, 3)));
    // A few renewals of club members whose month rolls over today (most renew on the 7th, see below).
    for (let i = 0; i < between(1, 4); i++)
      atMinute(day, minuteOfDay(), async () => {
        const m = pick(club);
        await env.stripe.renewSubscription(m.subId, { fails: chance(0.1) });
      });
  }

  // ---- What happened, day by day.

  // Tue 1 Dec: quiet after Black Friday. Two Stripe retries of events we had already answered.
  at(0, "10:14", async () => {
    const ev = env.stripe.deliveredEvents();
    await env.stripe.redeliver(ev[ev.length - 3]!.id);
    await env.stripe.redeliver(ev[ev.length - 4]!.id);
  });

  // Wed 2 Dec, 10:15-10:21 CET: Rhein-Apotheke imports its loyalty-card members into Stripe
  // (480 customers through the API). Mailchimp rate-limits; the worker drops 429s silently.
  const importEmails: string[] = [];
  for (let minute = 0; minute < 6; minute++)
    at(1, `09:${15 + minute}`, async () => {
      for (let i = 0; i < 80; i++) {
        const p = newPerson();
        importEmails.push(p.email);
        const c = await env.stripe.createCustomer(PHARMACY.stripeAccount, { email: p.email, name: p.name, metadata: { source: "loyalty-import" } });
        customers.get(PHARMACY.stripeAccount)!.push({ id: c.id, name: p.name, email: p.email });
      }
    });

  // Thu 3 Dec, 15:02-15:40 CET: Stripe delays webhook deliveries, then delivers the backlog
  // newest first and resends a batch of events we had already acknowledged.
  at(2, "14:02", async () => env.stripe.holdWebhooks());
  at(2, "14:40", async () => {
    await env.stripe.releaseWebhooks("reverse");
  });
  at(2, "14:44", async () => {
    const ev = env.stripe.deliveredEvents().slice(-120);
    for (const e of ev.filter((_, i) => i % 3 === 0)) await env.stripe.redeliver(e.id);
  });

  // Fri 4 Dec, 14:10-14:52 CET: Mailchimp API outage (503). Each event is tried three times,
  // a minute apart, then dropped with a warning.
  const outageBuyers: string[] = [];
  at(3, "13:10", async () => env.mailchimp.startOutage(503));
  for (let m = 0; m < 42; m += 3)
    at(3, `13:${String(10 + m).padStart(2, "0")}`, async () => {
      const r = await buy(COFFEE.stripeAccount, { promotions: "opt_in", amount: between(20, 60) * 100 });
      outageBuyers.push(r.customer.email!);
    });
  at(3, "13:52", async () => env.mailchimp.recover());

  // Sat 5 Dec: Jura Bikes staff test the new winter shop in live mode with made-up emails;
  // Rhein-Apotheke's agency tries Checkout in test mode.
  for (const [hhmm, email] of [["09:21", "test@test.com"], ["09:24", "test2@test.com"], ["09:31", "asdf@mailinator.com"]] as const)
    at(4, hhmm, async () => {
      await buy(BIKES.stripeAccount, { person: { name: "Test Order", email }, promotions: "opt_in", amount: 100 });
    });
  const testModeEmails: string[] = [];
  for (const [hhmm, n] of [["13:05", 1], ["13:07", 2], ["13:12", 3], ["13:40", 4]] as const)
    at(4, hhmm, async () => {
      const email = `test-kunde${n}@example.ch`;
      testModeEmails.push(email);
      await buy(PHARMACY.stripeAccount, { person: { name: `Test Kunde ${n}`, email }, promotions: "opt_in", livemode: false });
    });

  // Sun 6 Dec: Alpenrose Bakery disconnected the app on Friday, but its Stripe account still
  // sends webhooks to our endpoint. Night-time requests with bad signatures.
  for (const hhmm of ["08:12", "11:47", "16:30"])
    at(5, hhmm, async () => {
      await env.stripe.checkout(DISCONNECTED, { ...newPerson(), promotions: "opt_in" });
    });
  for (const hhmm of ["02:13", "02:13", "02:14", "02:14", "02:15"])
    at(5, hhmm, async () => {
      await badSignature(env);
    });

  // Mon 7 Dec, 06:00 CET: the espresso club's monthly renewals all bill at once, while
  // Rheinhafen's own Mailchimp import runs on the same API key and Mailchimp rate-limits us.
  const renewed: string[] = [];
  at(6, "05:00", async () => {
    env.mailchimp.failNext(45, 429);
    for (const [i, m] of club.slice(0, 140).entries()) {
      const fails = i % 17 === 5;
      await env.stripe.renewSubscription(m.subId, { fails });
      if (!fails) renewed.push(m.email);
    }
  });
  // Mon 7 Dec: a Jura Bikes customer changes their email address in the customer portal.
  let emailChange: { from: string; to: string } | undefined;
  at(6, "18:22", async () => {
    const c = customers.get(BIKES.stripeAccount)![3]!;
    const to = c.email.replace(/^([^@]+)@.*/, "$1.private@example.ch");
    emailChange = { from: c.email, to };
    await env.stripe.updateCustomer(c.id, { email: to });
  });
  // Mon 7 Dec: a few cancellations and pauses in the club.
  at(6, "09:30", () => env.stripe.cancelSubscription(club[20]!.subId, { atPeriodEnd: true }));
  at(6, "12:05", () => env.stripe.pauseSubscription(club[33]!.subId));
  at(6, "19:40", () => env.stripe.cancelSubscription(club[41]!.subId));

  // Tue 8 Dec: busy pre-Christmas Tuesday. A short 429 burst in the morning, a Mailchimp 502
  // blip in the afternoon, Stripe retries, a dropped invalid email and more cancellations.
  at(7, "08:31", async () => env.mailchimp.failNext(40, 429));
  at(7, "15:47", async () => env.mailchimp.failNext(12, 502));
  at(7, "11:02", async () => {
    const ev = env.stripe.deliveredEvents().slice(-30);
    for (const e of ev.filter((_, i) => i % 4 === 0)) await env.stripe.redeliver(e.id);
  });
  at(7, "16:20", async () => {
    await buy(COFFEE.stripeAccount, { person: { name: "Max Muster", email: "max.muster@mailinator.com" }, promotions: "opt_in" });
  });
  at(7, "10:15", () => env.stripe.resumeSubscription(club[33]!.subId));
  at(7, "17:55", () => env.stripe.cancelSubscription(club[57]!.subId, { atPeriodEnd: true }));
  at(7, "20:10", () => env.stripe.emitNoise(DISCONNECTED, "invoice.paid", 2));

  // ---- Run it.
  actions.sort((a, b) => a.at - b.at);
  let nextMidnight = WEEK_START + DAY;
  for (const action of actions) {
    while (nextMidnight <= action.at) {
      await env.advance(nextMidnight - env.clock.now());
      snapshots.push(snapshot(env, metricKeys));
      nextMidnight += DAY;
    }
    if (action.at > env.clock.now()) await env.advance(action.at - env.clock.now());
    await action.run();
  }
  while (nextMidnight <= WEEK_END) {
    await env.advance(nextMidnight - env.clock.now());
    snapshots.push(snapshot(env, metricKeys));
    nextMidnight += DAY;
  }

  // ---- Split the log per UTC day, dropping the warm-up.
  const byDay = new Map<string, string[]>();
  for (const line of readFileSync(tmpLog, "utf8").split("\n")) {
    if (!line) continue;
    const day = line.slice(7, 17);
    if (day < "2026-12-01" || day > "2026-12-08") continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day)!.push(line);
  }
  for (const [day, lines] of byDay) writeFileSync(`ops/logs/${day}.jsonl`, lines.join("\n") + "\n");

  const days = new Map<string, Record<string, number>>();
  for (let d = 0; d < 8; d++) {
    const date = new Date(WEEK_START + d * DAY).toISOString().slice(0, 10);
    const row: Record<string, number> = {};
    for (const k of metricKeys) row[k] = snapshots[d + 1]![k]! - snapshots[d]![k]!;
    days.set(date, row);
  }

  // ---- Facts for the hand-written files.
  const missing = (list: string, emails: string[]) => emails.filter((e) => !env.mailchimp.peek(list, e)).length;
  facts.push(`2 Dec import: ${importEmails.length} customers, missing from Mailchimp: ${missing(PHARMACY.mailchimpListId, importEmails)}`);
  facts.push(`4 Dec outage: ${outageBuyers.length} Coffee buyers during outage, missing: ${missing(COFFEE.mailchimpListId, outageBuyers)}`);
  const staleLastPaid = renewed.filter((e) => env.mailchimp.peek(COFFEE.mailchimpListId, e)?.merge_fields.LAST_PAID_AT !== "2026-12-07").length;
  facts.push(`7 Dec renewals: ${renewed.length} paid, LAST_PAID_AT not 2026-12-07: ${staleLastPaid}`);
  if (emailChange)
    facts.push(
      `7 Dec email change ${emailChange.from} -> ${emailChange.to}: old=${env.mailchimp.peek(BIKES.mailchimpListId, emailChange.from)?.status} new=${env.mailchimp.peek(BIKES.mailchimpListId, emailChange.to)?.status}`,
    );
  facts.push(`5 Dec test mode: ${testModeEmails.map((e) => `${e}=${env.mailchimp.peek(PHARMACY.mailchimpListId, e)?.status}`).join(", ")}`);
  facts.push(`Mailchimp calls: ${env.mailchimp.calls().length}, 429: ${env.mailchimp.calls().filter((c) => c.status === 429).length}, 5xx: ${env.mailchimp.calls().filter((c) => c.status >= 500).length}, 400: ${env.mailchimp.calls().filter((c) => c.status === 400).length}`);
  facts.push(`Queue left at end: ${env.app.queue.size()}, alerts fired: ${env.app.alerts.fired().length}`);
  return { days, facts };
}

function snapshot(env: LabEnvironment, keys: string[]): Record<string, number> {
  return Object.fromEntries(keys.map((k) => [k, env.app.metrics.get(k)]));
}

/** A request to the webhook endpoint signed with the wrong secret (a scanner, or a stale test setup). */
async function badSignature(env: LabEnvironment) {
  const body = JSON.stringify({ id: "evt_test_webhook", type: "customer.created", account: "acct_unknown", data: { object: {} } });
  const t = Math.floor(env.clock.now() / 1000);
  const v1 = createHmac("sha256", "whsec_wrong").update(`${t}.${body}`).digest("hex");
  await env.app.handleStripeWebhook({ body, headers: { "stripe-signature": `t=${t},v1=${v1}` } });
}
