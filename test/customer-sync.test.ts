import { describe, expect, it } from "vitest";
import { MINUTE } from "../src/clock.js";
import { BIKES, COFFEE, createLabEnvironment } from "../src/lab-environment.js";

describe("customer sync", () => {
  it("adds a new Stripe customer to the merchant's audience with name and Stripe id", async () => {
    const env = createLabEnvironment();
    const customer = await env.stripe.createCustomer(COFFEE.stripeAccount, {
      email: "Anna.Meier@example.ch",
      name: "Anna Meier",
    });
    await env.advance(MINUTE);

    const member = env.mailchimp.peek(COFFEE.mailchimpListId, "anna.meier@example.ch");
    expect(member?.merge_fields).toMatchObject({ FNAME: "Anna", LNAME: "Meier", STRIPE_ID: customer.id });
  });

  it("pushes name changes", async () => {
    const env = createLabEnvironment();
    const customer = await env.stripe.createCustomer(COFFEE.stripeAccount, {
      email: "noah@example.ch",
      name: "Noah Weber",
    });
    await env.stripe.updateCustomer(customer.id, { name: "Noah Weber-Keller" });
    await env.advance(MINUTE);

    expect(env.mailchimp.peek(COFFEE.mailchimpListId, "noah@example.ch")?.merge_fields.LNAME).toBe("Weber-Keller");
  });

  it("keeps each merchant's customers in that merchant's audience", async () => {
    const env = createLabEnvironment();
    await env.stripe.createCustomer(BIKES.stripeAccount, { email: "lina@example.ch", name: "Lina Fischer" });
    await env.advance(MINUTE);

    expect(env.mailchimp.peek(BIKES.mailchimpListId, "lina@example.ch")).toBeDefined();
    expect(env.mailchimp.peek(COFFEE.mailchimpListId, "lina@example.ch")).toBeUndefined();
  });
});

describe("checkout sync", () => {
  it("subscribes a buyer who ticked the newsletter box", async () => {
    const env = createLabEnvironment();
    await env.stripe.checkout(COFFEE.stripeAccount, {
      email: "mia@example.ch",
      name: "Mia Schmid",
      promotions: "opt_in",
      currency: "usd",
    });
    await env.advance(MINUTE);

    const member = env.mailchimp.peek(COFFEE.mailchimpListId, "mia@example.ch");
    expect(member?.status).toBe("subscribed");
    expect(member?.merge_fields).toMatchObject({ FNAME: "Mia", LNAME: "Schmid" });
  });
});

describe("payments", () => {
  it("records the date of the last paid invoice", async () => {
    const env = createLabEnvironment({ start: new Date("2026-12-08T09:00:00Z") });
    await env.stripe.checkout(COFFEE.stripeAccount, {
      email: "leon@example.ch",
      promotions: "opt_in",
      subscription: { plan: "Espresso club, monthly" },
    });
    await env.advance(MINUTE);

    expect(env.mailchimp.peek(COFFEE.mailchimpListId, "leon@example.ch")?.merge_fields.LAST_PAID_AT).toBe("2026-12-08");
  });
});
