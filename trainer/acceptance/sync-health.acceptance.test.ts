/**
 * HIDDEN ACCEPTANCE SUITE for ENG-121 (sync health). Trainers only.
 *
 * The Black Friday write-up (ops/errors/) names the two methods a
 * good spec will pin. If a spec chose other names, map them
 * in `failedRecords` and `retryFailed` below; that's a 1-minute change and
 * doesn't count against them. A missing capability does.
 *
 *   npx vitest run --config trainer/acceptance/vitest.config.ts sync-health
 */
import { describe, expect, it } from "vitest";
import { HOUR, MINUTE } from "../../src/clock.js";
import { BIKES, COFFEE, createLabEnvironment, type LabEnvironment } from "../../src/lab-environment.js";

interface FailedRecord {
  customerId: string;
  reason: string;
  [key: string]: unknown;
}

function failedRecords(env: LabEnvironment): FailedRecord[] {
  const app = env.app as unknown as { failedRecords?: () => FailedRecord[] };
  if (typeof app.failedRecords !== "function") {
    throw new Error("app.failedRecords() not found: failed records aren't visible (or the spec named them differently)");
  }
  return app.failedRecords();
}

async function retryFailed(env: LabEnvironment): Promise<void> {
  const app = env.app as unknown as { retryFailedRecords?: () => Promise<unknown> };
  if (typeof app.retryFailedRecords !== "function") {
    throw new Error("app.retryFailedRecords() not found: failed records can't be retried (or the spec named it differently)");
  }
  await app.retryFailedRecords();
}

/** Every alert the app fired. The app fires no others, so whatever a build names it, it counts. */
function syncAlerts(env: LabEnvironment) {
  return env.app.alerts.fired();
}

describe("ENG-121 rule 1: every failed record is visible with a reason", () => {
  it("a buyer whose email Mailchimp rejects is a failed record with Mailchimp's reason", async () => {
    const env = createLabEnvironment();
    const { customer } = await env.stripe.checkout(BIKES.stripeAccount, {
      email: "test@test.com",
      name: "Shop Test",
      promotions: "opt_in",
    });
    await env.advance(10 * MINUTE);

    const record = failedRecords(env).find((r) => r.customerId === customer.id);
    expect(record, "rejected email should be recorded").toBeDefined();
    expect(record!.reason).toMatch(/email|fake|invalid/i);
  });

  it("a customer that keeps failing during an outage is a failed record with the error", async () => {
    const env = createLabEnvironment();
    env.mailchimp.startOutage(503);
    const { customer } = await env.stripe.checkout(BIKES.stripeAccount, { email: "luca@example.ch", promotions: "opt_in" });
    await env.advance(2 * HOUR);

    const record = failedRecords(env).find((r) => r.customerId === customer.id);
    expect(record).toBeDefined();
    expect(record!.reason).toMatch(/503|unavailable/i);
  });
});

describe("ENG-121 rule 2: nothing fails silently", () => {
  it("after a sale under rate limits, every buyer is in Mailchimp or in the failed list", async () => {
    const env = createLabEnvironment({ mailchimp: { requestsPerMinute: 30 } });
    const buyers: Array<{ id: string; email: string }> = [];
    for (let i = 0; i < 600; i++) {
      const email = i % 200 === 37 ? `test${i}@test.com` : `buyer${i}@example.ch`;
      const { customer } = await env.stripe.checkout(BIKES.stripeAccount, { email, promotions: "opt_in" });
      buyers.push({ id: customer.id, email });
      if (i % 60 === 59) await env.advance(MINUTE);
    }
    await env.advance(3 * HOUR);

    const failed = new Set(failedRecords(env).map((r) => r.customerId));
    const lost = buyers.filter(
      (c) => !failed.has(c.id) && !["subscribed", "pending"].includes(env.mailchimp.peek(BIKES.mailchimpListId, c.email)?.status ?? ""),
    );
    expect(lost.map((c) => `${c.id} ${c.email}`)).toEqual([]);
  });
});

describe("ENG-121 rule 3: failed records can be retried", () => {
  it("retrying after recovery syncs them and clears the list", async () => {
    const env = createLabEnvironment();
    env.mailchimp.startOutage(503);
    const { customer } = await env.stripe.checkout(COFFEE.stripeAccount, { email: "mia@example.ch", promotions: "opt_in" });
    await env.advance(2 * HOUR);
    expect(failedRecords(env).some((r) => r.customerId === customer.id)).toBe(true);

    env.mailchimp.recover();
    await retryFailed(env);
    await env.advance(10 * MINUTE);

    expect(["subscribed", "pending"]).toContain(env.mailchimp.peek(COFFEE.mailchimpListId, "mia@example.ch")?.status);
    expect(failedRecords(env).some((r) => r.customerId === customer.id)).toBe(false);
  });
});

describe("ENG-121 rule 4: an alert fires past 5% failures in 15 minutes", () => {
  async function createSpread(env: LabEnvironment, count: number) {
    for (let i = 0; i < count; i++) {
      await env.stripe.createCustomer(COFFEE.stripeAccount, { email: `c${i}@example.ch` });
      await env.advance(20_000);
    }
  }

  it("does not fire for one failure in 30 attempts", async () => {
    const env = createLabEnvironment();
    env.mailchimp.failNext(1, 500);
    await createSpread(env, 30);
    await env.advance(15 * MINUTE);
    expect(syncAlerts(env)).toHaveLength(0);
  });

  it("fires once for 10 failures in 30 attempts", async () => {
    const env = createLabEnvironment();
    env.mailchimp.failNext(10, 500);
    await createSpread(env, 30);
    await env.advance(15 * MINUTE);
    expect(syncAlerts(env)).toHaveLength(1);
  });

  async function steady(env: LabEnvironment, prefix: string, minutes: number) {
    for (let i = 0; i < minutes; i++) {
      await env.stripe.createCustomer(COFFEE.stripeAccount, { email: `${prefix}${i}@example.ch` });
      await env.advance(MINUTE);
    }
  }

  it("fires once per incident: once in a two-hour outage, again only after a full healthy window", async () => {
    const outage = createLabEnvironment();
    outage.mailchimp.startOutage(503);
    await steady(outage, "o", 120);
    expect(syncAlerts(outage), "one alert for one two-hour outage").toHaveLength(1);

    // Recovered for a full window, then a second outage: a new incident.
    const two = createLabEnvironment();
    two.mailchimp.startOutage(503);
    await steady(two, "a", 30);
    two.mailchimp.recover();
    await steady(two, "b", 30);
    two.mailchimp.startOutage(503);
    await steady(two, "c", 30);
    expect(syncAlerts(two), "a second outage after a healthy window is a new incident").toHaveLength(2);

    // A brief dip under 5% mid-incident is not the end of it.
    const dip = createLabEnvironment();
    for (let i = 0; i < 40; i++) await dip.stripe.createCustomer(COFFEE.stripeAccount, { email: `w${i}@example.ch` });
    await dip.advance(MINUTE);
    dip.mailchimp.startOutage(503);
    await steady(dip, "d", 4);
    dip.mailchimp.recover();
    for (let i = 0; i < 200; i++) await dip.stripe.createCustomer(COFFEE.stripeAccount, { email: `e${i}@example.ch` });
    await dip.advance(3 * MINUTE);
    dip.mailchimp.startOutage(503);
    await steady(dip, "f", 10);
    expect(syncAlerts(dip), "the incident hadn't been healthy for a full window").toHaveLength(1);
  });
});
