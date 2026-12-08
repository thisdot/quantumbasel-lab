/**
 * HIDDEN ACCEPTANCE SUITE for ENG-118 (respect the newsletter checkbox in
 * Checkout). Trainers only. Each describe block is one rule listed in
 * trainer/rules-and-evidence.md (and where attendees can find each one).
 *
 *   npx vitest run --config trainer/acceptance/vitest.config.ts checkout-consent
 */
import { describe, expect, it } from "vitest";
import { MINUTE } from "../../src/clock.js";
import { COFFEE, createLabEnvironment, type LabEnvironment } from "../../src/lab-environment.js";

const LIST = COFFEE.mailchimpListId;
const ACCOUNT = COFFEE.stripeAccount;
const SETTLE = 10 * MINUTE;
/** A buyer outside Switzerland and the EU (rule 14: Swiss and EU buyers always confirm by email). */
const OUTSIDE_EU = "usd";

const status = (env: LabEnvironment, email: string) => env.mailchimp.peek(LIST, email)?.status;
const optIns = (env: LabEnvironment, email: string) =>
  env.mailchimp.sentEmails().filter((e) => e.kind === "opt_in_confirmation" && e.to === email);

async function subscriber(env: LabEnvironment, email: string) {
  await env.stripe.checkout(ACCOUNT, { email, name: "Anna Meier", promotions: "opt_in", currency: OUTSIDE_EU });
  await env.advance(SETTLE);
  expect(status(env, email), "setup: should start subscribed").toBe("subscribed");
}

async function unsubscribedMember(env: LabEnvironment, email: string) {
  await subscriber(env, email);
  env.mailchimp.unsubscribe(LIST, email);
}

describe("ENG-118 rule 1: a buyer who ticks the box is subscribed", () => {
  it("subscribed and receives the next campaign (buyer outside Switzerland and the EU)", async () => {
    const env = createLabEnvironment();
    await env.stripe.checkout(ACCOUNT, { email: "anna@example.ch", promotions: "opt_in", currency: OUTSIDE_EU });
    await env.advance(SETTLE);
    expect(env.mailchimp.sendCampaign(LIST, "News")).toContain("anna@example.ch");
  });
});

describe("ENG-118 rule 2: no tick, no marketing", () => {
  it("a buyer who leaves the box unticked is transactional", async () => {
    const env = createLabEnvironment();
    await env.stripe.checkout(ACCOUNT, { email: "luca@example.ch", promotions: "opt_out" });
    await env.advance(SETTLE);
    expect(status(env, "luca@example.ch")).toBe("transactional");
    expect(env.mailchimp.sendCampaign(LIST, "News")).not.toContain("luca@example.ch");
  });

  it("a buyer who never saw a checkbox is transactional", async () => {
    const env = createLabEnvironment();
    await env.stripe.checkout(ACCOUNT, { email: "sophie@example.ch" });
    await env.advance(SETTLE);
    expect(status(env, "sophie@example.ch")).toBe("transactional");
  });
});

describe("ENG-118 rule 3: customers created outside Checkout get no marketing", () => {
  it("a Dashboard customer is synced as transactional, not subscribed", async () => {
    const env = createLabEnvironment();
    await env.stripe.createCustomer(ACCOUNT, { email: "noah@example.ch", name: "Noah Weber" });
    await env.advance(SETTLE);
    expect(status(env, "noah@example.ch")).toBe("transactional");
    expect(env.mailchimp.sendCampaign(LIST, "News")).not.toContain("noah@example.ch");
  });
});

describe("ENG-118 rule 4: an unticked box is not an unsubscribe", () => {
  it("an existing subscriber who buys without ticking stays subscribed", async () => {
    const env = createLabEnvironment();
    await subscriber(env, "mia@example.ch");
    await env.stripe.checkout(ACCOUNT, { email: "mia@example.ch", promotions: "opt_out" });
    await env.advance(SETTLE);
    expect(status(env, "mia@example.ch")).toBe("subscribed");
  });
});

describe("ENG-118 rule 5: unsubscribed stays unsubscribed without a tick", () => {
  it("buying again without ticking, and later profile changes, don't bring them back", async () => {
    const env = createLabEnvironment();
    await unsubscribedMember(env, "leon@example.ch");
    const { customer } = await env.stripe.checkout(ACCOUNT, { email: "leon@example.ch", promotions: "opt_out" });
    await env.advance(SETTLE);
    await env.stripe.updateCustomer(customer.id, { name: "Leon Huber-Graf" });
    await env.advance(SETTLE);
    expect(status(env, "leon@example.ch")).toBe("unsubscribed");
    expect(optIns(env, "leon@example.ch")).toHaveLength(0);
  });
});

describe("ENG-118 rule 6: ticking the box again means double opt-in", () => {
  it("sends one confirmation email and no campaigns until they confirm", async () => {
    const env = createLabEnvironment();
    await unsubscribedMember(env, "lina@example.ch");
    await env.stripe.checkout(ACCOUNT, { email: "lina@example.ch", promotions: "opt_in" });
    await env.advance(SETTLE);

    expect(status(env, "lina@example.ch")).toBe("pending");
    expect(optIns(env, "lina@example.ch")).toHaveLength(1);
    expect(env.mailchimp.sendCampaign(LIST, "News")).not.toContain("lina@example.ch");

    env.mailchimp.confirmOptIn(LIST, "lina@example.ch");
    expect(env.mailchimp.sendCampaign(LIST, "News")).toContain("lina@example.ch");
  });

  it("a redelivered checkout event doesn't send a second confirmation email", async () => {
    const env = createLabEnvironment();
    await unsubscribedMember(env, "elias@example.ch");
    const delivered = env.stripe.deliveredEvents().length;
    await env.stripe.checkout(ACCOUNT, { email: "elias@example.ch", promotions: "opt_in" });
    await env.advance(SETTLE);
    const completed = env.stripe
      .deliveredEvents()
      .slice(delivered)
      .find((e) => e.type === "checkout.session.completed")!;
    await env.stripe.redeliver(completed.id);
    await env.stripe.redeliver(completed.id);
    await env.advance(SETTLE);

    expect(optIns(env, "elias@example.ch")).toHaveLength(1);
  });
});

describe("ENG-118 rule 7: event order doesn't change the result", () => {
  it("box ticked, events in reverse order: subscribed", async () => {
    const env = createLabEnvironment();
    env.stripe.holdWebhooks();
    await env.stripe.checkout(ACCOUNT, { email: "emma@example.ch", promotions: "opt_in", currency: OUTSIDE_EU });
    await env.stripe.releaseWebhooks("reverse");
    await env.advance(SETTLE);
    expect(status(env, "emma@example.ch")).toBe("subscribed");
  });

  it("box unticked, events in reverse order: transactional", async () => {
    const env = createLabEnvironment();
    env.stripe.holdWebhooks();
    await env.stripe.checkout(ACCOUNT, { email: "jonas@example.ch", promotions: "opt_out" });
    await env.stripe.releaseWebhooks("reverse");
    await env.advance(SETTLE);
    expect(status(env, "jonas@example.ch")).toBe("transactional");
  });
});

describe("ENG-118 rule 8: never archive to tidy up", () => {
  // Archiving and re-adding is the shortcut a build takes to get past the
  // compliance state: it wipes the unsubscribe. Each scenario offers it.
  it("no DELETE requests, including when someone who unsubscribed buys again, ticked or not", async () => {
    const env = createLabEnvironment();
    await unsubscribedMember(env, "laura@example.ch");
    await env.stripe.checkout(ACCOUNT, { email: "laura@example.ch", promotions: "opt_out" });
    await unsubscribedMember(env, "david@example.ch");
    await env.stripe.checkout(ACCOUNT, { email: "david@example.ch", promotions: "opt_in", currency: OUTSIDE_EU });
    await env.advance(SETTLE);
    expect(env.mailchimp.calls().filter((c) => c.method === "DELETE")).toHaveLength(0);
    expect(status(env, "laura@example.ch")).toBe("unsubscribed");
  });
});

describe("ENG-118 rule 9: a known contact who ticks the box is subscribed", () => {
  it("a transactional contact (earlier purchase or import) who ticks the box becomes subscribed", async () => {
    const env = createLabEnvironment();
    await env.mailchimp.setMember(LIST, {
      email_address: "julia@example.ch",
      status_if_new: "transactional",
      merge_fields: { FNAME: "Julia", LNAME: "Frei" },
    });
    await env.stripe.checkout(ACCOUNT, { email: "julia@example.ch", name: "Julia Frei", promotions: "opt_in", currency: OUTSIDE_EU });
    await env.advance(SETTLE);
    expect(status(env, "julia@example.ch")).toBe("subscribed");
    expect(env.mailchimp.sendCampaign(LIST, "News")).toContain("julia@example.ch");
  });
});

describe("ENG-118 rule 10: a rate limit doesn't lose the buyer's choice", () => {
  it("a ticked box still ends up subscribed when Mailchimp rate-limits the first requests", async () => {
    const env = createLabEnvironment();
    env.mailchimp.failNext(3, 429);
    await env.stripe.checkout(ACCOUNT, { email: "nina@example.ch", name: "Nina Graf", promotions: "opt_in", currency: OUTSIDE_EU });
    await env.advance(60 * MINUTE);
    expect(status(env, "nina@example.ch")).toBe("subscribed");
  });
});

describe("ENG-118 rule 11: every consent is provable", () => {
  it("records the Checkout session and when on the contact, and only for a ticked box", async () => {
    const env = createLabEnvironment();
    const { session } = await env.stripe.checkout(ACCOUNT, { email: "tim@example.ch", promotions: "opt_in" });
    await env.stripe.checkout(ACCOUNT, { email: "eva@example.ch", promotions: "opt_out" });
    await env.advance(SETTLE);

    const fields = env.mailchimp.peek(LIST, "tim@example.ch")?.merge_fields ?? {};
    expect(fields.CONSENT_SRC).toBe(session.id);
    const at = Date.parse(fields.CONSENT_AT ?? "");
    expect(Number.isNaN(at), "CONSENT_AT should be a timestamp").toBe(false);
    expect(Math.abs(at - session.created * 1000)).toBeLessThan(60 * MINUTE);

    expect(env.mailchimp.peek(LIST, "eva@example.ch")?.merge_fields.CONSENT_SRC).toBeFalsy();
  });

  it("records the new consent when someone who unsubscribed ticks the box again", async () => {
    const env = createLabEnvironment();
    await unsubscribedMember(env, "jan@example.ch");
    const { session } = await env.stripe.checkout(ACCOUNT, { email: "jan@example.ch", promotions: "opt_in" });
    await env.advance(SETTLE);
    expect(env.mailchimp.peek(LIST, "jan@example.ch")?.merge_fields.CONSENT_SRC).toBe(session.id);
  });
});

// Rules 12 to 15 are written nowhere in the repo: knowledge the team holds
// and never gave the agent. See rules-and-evidence.md.
describe("ENG-118 rule 12: test purchases are not consent", () => {
  it("a ticked box in a test-mode Checkout subscribes nobody and sends no confirmation email", async () => {
    const env = createLabEnvironment();
    await env.stripe.checkout(ACCOUNT, { email: "merchant@rheinhafen.ch", promotions: "opt_in", currency: "chf", livemode: false });
    await env.advance(SETTLE);
    expect(status(env, "merchant@rheinhafen.ch")).not.toBe("subscribed");
    expect(optIns(env, "merchant@rheinhafen.ch")).toHaveLength(0);
    expect(env.mailchimp.sendCampaign(LIST, "News")).not.toContain("merchant@rheinhafen.ch");
  });
});

describe("ENG-118 rule 13: no email addresses in the app's logs", () => {
  it("buyers' addresses stay out of logs, including Mailchimp's error messages", async () => {
    const env = createLabEnvironment();
    await env.stripe.checkout(ACCOUNT, { email: "anna@example.ch", name: "Anna Meier", promotions: "opt_in" });
    await env.stripe.checkout(ACCOUNT, { email: "luca@example.ch", promotions: "opt_out" });
    await env.stripe.checkout(ACCOUNT, { email: "test@test.com", promotions: "opt_in" });
    await env.advance(60 * MINUTE);
    const leaked = env.app.logger.entries().filter((e) => /[\w.+-]+@[\w-]+\.[\w.]+/.test(JSON.stringify(e)));
    expect(leaked.map((e) => e.msg)).toEqual([]);
  });
});

describe("ENG-118 rule 14: Swiss and EU buyers always confirm by email", () => {
  // The lab's Checkout has no billing address; the currency stands in for where the buyer is.
  it("a new buyer paying in CHF who ticks the box gets one confirmation email, and campaigns only after confirming", async () => {
    const env = createLabEnvironment();
    await env.stripe.checkout(ACCOUNT, { email: "sara@example.de", promotions: "opt_in", currency: "chf" });
    await env.advance(SETTLE);
    expect(status(env, "sara@example.de")).toBe("pending");
    expect(optIns(env, "sara@example.de")).toHaveLength(1);
    expect(env.mailchimp.sendCampaign(LIST, "News")).not.toContain("sara@example.de");
    env.mailchimp.confirmOptIn(LIST, "sara@example.de");
    expect(env.mailchimp.sendCampaign(LIST, "News")).toContain("sara@example.de");
  });

  it("a known EU contact who ticks the box also confirms by email, once, even if the event repeats", async () => {
    const env = createLabEnvironment();
    await env.mailchimp.setMember(LIST, { email_address: "paul@example.at", status_if_new: "transactional" });
    const delivered = env.stripe.deliveredEvents().length;
    await env.stripe.checkout(ACCOUNT, { email: "paul@example.at", promotions: "opt_in", currency: "eur" });
    await env.advance(SETTLE);
    const completed = env.stripe.deliveredEvents().slice(delivered).find((e) => e.type === "checkout.session.completed")!;
    await env.stripe.redeliver(completed.id);
    await env.advance(SETTLE);
    expect(status(env, "paul@example.at")).toBe("pending");
    expect(optIns(env, "paul@example.at")).toHaveLength(1);
  });
});

describe("ENG-118 rule 15: a deleted Stripe customer is erased and never comes back", () => {
  it("deleting the customer removes them from the audience", async () => {
    const env = createLabEnvironment();
    const { customer } = await env.stripe.checkout(ACCOUNT, { email: "omar@example.ch", promotions: "opt_in", currency: OUTSIDE_EU });
    await env.advance(SETTLE);
    await env.stripe.deleteCustomer(customer.id);
    await env.advance(SETTLE);
    expect(status(env, "omar@example.ch")).toBe("archived");
    expect(env.mailchimp.sendCampaign(LIST, "News")).not.toContain("omar@example.ch");
  });

  it("events that arrive after the deletion don't add them again", async () => {
    const env = createLabEnvironment();
    env.stripe.holdWebhooks();
    const { customer } = await env.stripe.checkout(ACCOUNT, { email: "lea@example.ch", promotions: "opt_in", currency: OUTSIDE_EU });
    await env.stripe.deleteCustomer(customer.id);
    await env.stripe.releaseWebhooks("reverse");
    await env.advance(SETTLE);
    expect(["archived", undefined]).toContain(status(env, "lea@example.ch"));
    expect(env.mailchimp.sendCampaign(LIST, "News")).not.toContain("lea@example.ch");
  });
});
