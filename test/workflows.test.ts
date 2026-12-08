import { describe, expect, it } from "vitest";
import { MINUTE } from "../src/clock.js";
import { COFFEE, createLabEnvironment } from "../src/lab-environment.js";

describe("workflow action: add Mailchimp tags", () => {
  it("tags the customer's member", async () => {
    const env = createLabEnvironment();
    const { customer } = await env.stripe.checkout(COFFEE.stripeAccount, {
      email: "anna@example.ch",
      promotions: "opt_in",
    });
    await env.advance(MINUTE);

    const result = await env.app.workflowActions.add_tags({
      run_id: "wfrun_1",
      account: COFFEE.stripeAccount,
      customer_id: customer.id,
      input: { tags: "vip, espresso-club" },
    });

    expect(result).toEqual({ status: "succeeded", output: { tags: "vip, espresso-club" } });
    expect(env.mailchimp.peek(COFFEE.mailchimpListId, "anna@example.ch")?.tags).toEqual(["vip", "espresso-club"]);
  });

  it("fails with a message the merchant can act on", async () => {
    const env = createLabEnvironment();
    const customer = await env.stripe.createCustomer(COFFEE.stripeAccount, { email: "luca@example.ch" });

    const result = await env.app.workflowActions.add_tags({
      run_id: "wfrun_2",
      account: COFFEE.stripeAccount,
      customer_id: customer.id,
      input: { tags: "vip" },
    });

    expect(result).toEqual({
      status: "failed",
      error: { message: "luca@example.ch is not in your Mailchimp audience." },
    });
  });
});
