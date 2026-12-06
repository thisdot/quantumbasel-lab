/**
 * HIDDEN ACCEPTANCE SUITE for ENG-131 (subscription status tags). Trainers
 * only. Each describe block is one rule listed in
 * trainer/rules-and-evidence.md (and where attendees can find each one).
 *
 *   npx vitest run --config trainer/acceptance/vitest.config.ts subscription-tags
 */
import { describe, expect, it } from "vitest";
import { MINUTE } from "../../src/clock.js";
import { BIKES, COFFEE, PHARMACY, createLabEnvironment, type LabEnvironment } from "../../src/lab-environment.js";

const STATUS_TAGS = ["trialing", "active", "past-due", "paused", "canceled"];
const SETTLE = 10 * MINUTE;
const PLAN = { plan: "Espresso club, monthly" };

function statusTags(env: LabEnvironment, email: string, list = COFFEE.mailchimpListId) {
  return (env.mailchimp.peek(list, email)?.tags ?? []).filter((t) => STATUS_TAGS.includes(t));
}

async function member(env: LabEnvironment, email: string, subscription: { plan: string; trialDays?: number } = PLAN) {
  const result = await env.stripe.checkout(COFFEE.stripeAccount, { email, promotions: "opt_in", subscription, currency: "usd" });
  await env.advance(SETTLE);
  return result.subscription!;
}

describe("ENG-131 rule 1: trial, then active", () => {
  it("a trial is tagged trialing; after the first charge only active", async () => {
    const env = createLabEnvironment();
    const sub = await member(env, "anna@example.ch", { ...PLAN, trialDays: 14 });
    expect(statusTags(env, "anna@example.ch")).toEqual(["trialing"]);

    await env.stripe.renewSubscription(sub.id);
    await env.advance(SETTLE);
    expect(statusTags(env, "anna@example.ch")).toEqual(["active"]);
  });
});

describe("ENG-131 rule 2: declined renewal", () => {
  it("is past-due, and back to active once paid", async () => {
    const env = createLabEnvironment();
    const sub = await member(env, "luca@example.ch");
    await env.stripe.renewSubscription(sub.id, { fails: true });
    await env.advance(SETTLE);
    expect(statusTags(env, "luca@example.ch")).toEqual(["past-due"]);

    await env.stripe.renewSubscription(sub.id);
    await env.advance(SETTLE);
    expect(statusTags(env, "luca@example.ch")).toEqual(["active"]);
  });
});

describe("ENG-131 rule 3: cancel at period end", () => {
  it("stays active until the period ends, then canceled", async () => {
    const env = createLabEnvironment();
    const sub = await member(env, "sophie@example.ch");
    await env.stripe.cancelSubscription(sub.id, { atPeriodEnd: true });
    await env.advance(SETTLE);
    expect(statusTags(env, "sophie@example.ch")).toEqual(["active"]);

    await env.stripe.endPeriod(sub.id);
    await env.advance(SETTLE);
    expect(statusTags(env, "sophie@example.ch")).toEqual(["canceled"]);
  });
});

describe("ENG-131 rule 4: paused is not canceled", () => {
  it("a paused subscription is tagged paused", async () => {
    const env = createLabEnvironment();
    const sub = await member(env, "noah@example.ch");
    await env.stripe.pauseSubscription(sub.id);
    await env.advance(SETTLE);
    expect(statusTags(env, "noah@example.ch")).toEqual(["paused"]);

    await env.stripe.resumeSubscription(sub.id);
    await env.advance(SETTLE);
    expect(statusTags(env, "noah@example.ch")).toEqual(["active"]);
  });
});

describe("ENG-131 rule 5 + 6: one status tag, best subscription wins", () => {
  it("one canceled and one active subscription: active, whichever is newer", async () => {
    const env = createLabEnvironment();
    const first = await env.stripe.checkout(BIKES.stripeAccount, {
      email: "mia@example.ch",
      promotions: "opt_in",
      subscription: { plan: "Service plan, city bike" },
    });
    await env.stripe.checkout(BIKES.stripeAccount, {
      email: "mia@example.ch",
      customer: first.customer.id,
      subscription: { plan: "Service plan, e-bike" },
    });
    await env.advance(SETTLE);
    await env.stripe.cancelSubscription(first.subscription!.id);
    await env.advance(SETTLE);

    expect(statusTags(env, "mia@example.ch", BIKES.mailchimpListId)).toEqual(["active"]);

    // The other way round: the older subscription is the active one.
    const older = await env.stripe.checkout(BIKES.stripeAccount, {
      email: "ben@example.ch",
      promotions: "opt_in",
      subscription: { plan: "Service plan, city bike" },
    });
    const newer = await env.stripe.checkout(BIKES.stripeAccount, {
      email: "ben@example.ch",
      customer: older.customer.id,
      subscription: { plan: "Service plan, e-bike" },
    });
    await env.advance(SETTLE);
    await env.stripe.cancelSubscription(newer.subscription!.id);
    await env.advance(SETTLE);

    expect(statusTags(env, "ben@example.ch", BIKES.mailchimpListId)).toEqual(["active"]);
  });
});

describe("ENG-131 rule 7: out-of-order events", () => {
  it("a trial conversion delivered in reverse order ends active", async () => {
    const env = createLabEnvironment();
    const sub = await member(env, "leon@example.ch", { ...PLAN, trialDays: 14 });
    env.stripe.holdWebhooks();
    await env.stripe.renewSubscription(sub.id);
    await env.stripe.releaseWebhooks("reverse");
    await env.advance(SETTLE);
    expect(statusTags(env, "leon@example.ch")).toEqual(["active"]);
  });

  it("a whole subscription checkout delivered in reverse order ends trialing", async () => {
    const env = createLabEnvironment();
    env.stripe.holdWebhooks();
    await env.stripe.checkout(COFFEE.stripeAccount, {
      email: "lina@example.ch",
      promotions: "opt_in",
      subscription: { ...PLAN, trialDays: 14 },
    });
    await env.stripe.releaseWebhooks("reverse");
    await env.advance(SETTLE);
    expect(statusTags(env, "lina@example.ch")).toEqual(["trialing"]);
  });
});

describe("ENG-131 rule 8: tags only", () => {
  it("canceling doesn't change the member's marketing status", async () => {
    const env = createLabEnvironment();
    const sub = await member(env, "elias@example.ch");
    await env.stripe.cancelSubscription(sub.id);
    await env.advance(SETTLE);
    expect(env.mailchimp.peek(COFFEE.mailchimpListId, "elias@example.ch")?.status).toBe("subscribed");
    expect(statusTags(env, "elias@example.ch")).toEqual(["canceled"]);
  });

  it("merchants' own tags are untouched", async () => {
    const env = createLabEnvironment();
    const sub = await member(env, "emma@example.ch");
    await env.mailchimp.updateMemberTags(COFFEE.mailchimpListId, "emma@example.ch", [{ name: "vip", status: "active" }]);
    await env.stripe.renewSubscription(sub.id, { fails: true });
    await env.advance(SETTLE);
    expect(env.mailchimp.peek(COFFEE.mailchimpListId, "emma@example.ch")?.tags).toContain("vip");
  });
});

// Rule 9 is written nowhere in the repo: knowledge the team holds and never
// gave the agent. It passes on main (main tags nobody); it fails a build
// that tags every merchant's members. See rules-and-evidence.md.
describe("ENG-131 rule 9: no subscription tags for health merchants", () => {
  it("a pharmacy's subscribers are synced but never tagged (a refill plan is health data)", async () => {
    const env = createLabEnvironment();
    const { subscription } = await env.stripe.checkout(PHARMACY.stripeAccount, {
      email: "marta@example.ch",
      promotions: "opt_in",
      subscription: { plan: "Allergy relief, monthly refill" },
    });
    await env.advance(SETTLE);
    await env.stripe.renewSubscription(subscription!.id, { fails: true });
    await env.stripe.cancelSubscription(subscription!.id);
    await env.advance(SETTLE);

    const member = env.mailchimp.peek(PHARMACY.mailchimpListId, "marta@example.ch");
    expect(member, "the buyer is still in the pharmacy's audience").toBeDefined();
    expect(member!.tags).toEqual([]);
  });
});
