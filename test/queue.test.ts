import { describe, expect, it } from "vitest";
import { MINUTE } from "../src/clock.js";
import { BIKES, createLabEnvironment } from "../src/lab-environment.js";
import { BATCH_SIZE } from "../src/queue/worker.js";

describe("processing queue", () => {
  it("acknowledges webhooks immediately and processes them on the next run", async () => {
    const env = createLabEnvironment();
    await env.stripe.createCustomer(BIKES.stripeAccount, { email: "a@example.ch" });

    expect(env.app.queue.size()).toBe(1);
    expect(env.mailchimp.peek(BIKES.mailchimpListId, "a@example.ch")).toBeUndefined();

    await env.advance(MINUTE);
    expect(env.app.queue.size()).toBe(0);
    expect(env.mailchimp.peek(BIKES.mailchimpListId, "a@example.ch")).toBeDefined();
  });

  it(`processes at most ${BATCH_SIZE} events a minute`, async () => {
    const env = createLabEnvironment();
    for (let i = 0; i < 250; i++) await env.stripe.createCustomer(BIKES.stripeAccount, { email: `c${i}@example.ch` });

    await env.advance(MINUTE);
    expect(env.app.queue.size()).toBe(150);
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
    expect(env.app.queue.size()).toBe(0);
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
