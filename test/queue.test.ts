import { describe, expect, it } from "vitest";
import { MINUTE } from "../src/clock.js";
import { BIKES, createLabEnvironment } from "../src/lab-environment.js";

describe("processing queue", () => {
  it("doesn't call Mailchimp while answering the webhook, and syncs within a minute", async () => {
    const env = createLabEnvironment();
    await env.stripe.createCustomer(BIKES.stripeAccount, { email: "a@example.ch" });

    expect(env.mailchimp.calls()).toHaveLength(0);

    await env.advance(MINUTE);
    expect(env.mailchimp.peek(BIKES.mailchimpListId, "a@example.ch")).toBeDefined();
  });

  it("syncs a burst of 250 new customers within 5 minutes, under Mailchimp's rate limit", async () => {
    const env = createLabEnvironment({ mailchimp: { requestsPerMinute: 120 } });
    const emails = Array.from({ length: 250 }, (_, i) => `c${i}@example.ch`);
    for (const email of emails) await env.stripe.createCustomer(BIKES.stripeAccount, { email });

    await env.advance(5 * MINUTE);
    expect(emails.filter((e) => !env.mailchimp.peek(BIKES.mailchimpListId, e))).toEqual([]);
  });

  it("retries an event that failed with a server error", async () => {
    const env = createLabEnvironment();
    await env.stripe.createCustomer(BIKES.stripeAccount, { email: "b@example.ch" });
    env.mailchimp.failNext(1, 500);

    await env.advance(2 * MINUTE);
    expect(env.mailchimp.peek(BIKES.mailchimpListId, "b@example.ch")).toBeDefined();
  });

  it("ignores events from accounts that are not connected", async () => {
    const env = createLabEnvironment();
    await env.stripe.createCustomer("acct_unknown", { email: "c@example.ch" });
    await env.advance(2 * MINUTE);
    expect(env.mailchimp.calls()).toHaveLength(0);
  });
});

describe("webhook endpoint", () => {
  it("rejects a webhook without a valid signature", async () => {
    const env = createLabEnvironment();
    const body = JSON.stringify({ id: "evt_forged", type: "customer.created", account: BIKES.stripeAccount });

    const response = await env.app.handleStripeWebhook({
      headers: { "stripe-signature": "t=0,v1=forged" },
      body,
    });

    expect(response.status).toBe(400);
    expect(env.app.queue.size()).toBe(0);
  });
});
