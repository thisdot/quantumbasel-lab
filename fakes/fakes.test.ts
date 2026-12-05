import { describe, expect, it } from "vitest";
import { FakeClock, MINUTE } from "../src/clock.js";
import { FakeMailchimp } from "./mailchimp.js";
import { MailchimpError } from "../src/mailchimp/types.js";
import { FakeStripe } from "./stripe.js";

const LIST = "list_test";

describe("fake Mailchimp", () => {
  it("rate-limits with 429", async () => {
    const clock = new FakeClock();
    const mc = new FakeMailchimp(clock, { requestsPerMinute: 2 });
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "subscribed" });
    await mc.setMember(LIST, { email_address: "b@example.ch", status_if_new: "subscribed" });
    const error = await mc.getMember(LIST, "a@example.ch").catch((e) => e);
    expect(error).toBeInstanceOf(MailchimpError);
    expect(error.status).toBe(429);
    clock.advance(MINUTE);
    await expect(mc.getMember(LIST, "a@example.ch")).resolves.toBeDefined();
  });

  it("refuses to subscribe an unsubscribed member directly (compliance state)", async () => {
    const mc = new FakeMailchimp(new FakeClock());
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "subscribed" });
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "subscribed", status: "unsubscribed" });
    await expect(
      mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "subscribed", status: "subscribed" }),
    ).rejects.toThrow("Member In Compliance State");
  });

  it("double opt-in: pending sends a confirmation email; confirming subscribes", async () => {
    const mc = new FakeMailchimp(new FakeClock());
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "unsubscribed" });
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "pending", status: "pending" });
    expect(mc.sentEmails().map((e) => e.kind)).toEqual(["opt_in_confirmation"]);
    mc.confirmOptIn(LIST, "a@example.ch");
    expect(mc.peek(LIST, "a@example.ch")?.status).toBe("subscribed");
  });

  it("archiving forgets the unsubscribe; re-adding starts fresh", async () => {
    const mc = new FakeMailchimp(new FakeClock());
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "subscribed" });
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "subscribed", status: "unsubscribed" });
    await mc.archiveMember(LIST, "a@example.ch");
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "subscribed" });
    expect(mc.peek(LIST, "a@example.ch")?.status).toBe("subscribed");
  });

  it("records every request", async () => {
    const mc = new FakeMailchimp(new FakeClock());
    mc.failNext(1);
    await mc.getMember(LIST, "x@example.ch").catch(() => {});
    await mc.getMember(LIST, "x@example.ch");
    expect(mc.calls().map((c) => `${c.method} ${c.status}`)).toEqual(["GET 429", "GET 200"]);
  });
});

describe("fake Mailchimp email checks", () => {
  it("rejects addresses that look fake", async () => {
    const mc = new FakeMailchimp(new FakeClock());
    await expect(mc.setMember(LIST, { email_address: "test@test.com", status_if_new: "subscribed" })).rejects.toThrow(
      "looks fake or invalid",
    );
    await expect(mc.setMember(LIST, { email_address: "anna at example.ch", status_if_new: "subscribed" })).rejects.toThrow(
      "Invalid Resource",
    );
  });

  it("recipients can unsubscribe from a campaign", async () => {
    const mc = new FakeMailchimp(new FakeClock());
    await mc.setMember(LIST, { email_address: "a@example.ch", status_if_new: "subscribed" });
    mc.unsubscribe(LIST, "a@example.ch");
    expect(mc.sendCampaign(LIST, "News")).toEqual([]);
  });
});

describe("fake Stripe", () => {
  function receiver() {
    const seen: Array<{ id: string; type: string; prev?: unknown; signature?: string }> = [];
    return {
      seen,
      fn: async (req: { headers: Record<string, string>; body: string }) => {
        const event = JSON.parse(req.body);
        seen.push({ id: event.id, type: event.type, prev: event.data.previous_attributes, signature: req.headers["stripe-signature"] });
        return { status: 200 };
      },
    };
  }

  it("redelivers events with the same id, signed, with previous attributes", async () => {
    const stripe = new FakeStripe(new FakeClock());
    const r = receiver();
    stripe.connect(r.fn);
    const customer = await stripe.createCustomer("acct_x", { email: "a@example.ch", name: "A" });
    const event = await stripe.updateCustomer(customer.id, { name: "B" });
    await stripe.redeliver(event.id);
    expect(r.seen.map((s) => s.id)).toEqual(["evt_000001", "evt_000002", "evt_000002"]);
    expect(r.seen[1]?.prev).toEqual({ name: "A" });
    expect(r.seen[0]?.signature).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
  });

  it("checkout of a subscription emits the customer, subscription, invoice and session events", async () => {
    const stripe = new FakeStripe(new FakeClock());
    const r = receiver();
    stripe.connect(r.fn);
    const result = await stripe.checkout("acct_x", {
      email: "a@example.ch",
      promotions: "opt_in",
      subscription: { plan: "Monthly", trialDays: 14 },
    });
    expect(result.subscription?.status).toBe("trialing");
    const types = r.seen.map((s) => s.type);
    expect(types[0]).toBe("customer.created");
    expect(types).toContain("customer.subscription.created");
    expect(types).toContain("invoice.paid");
    expect(types.at(-1)).toBe("checkout.session.completed");
  });

  it("a failed renewal makes the subscription past_due; holding webhooks can reverse their order", async () => {
    const stripe = new FakeStripe(new FakeClock());
    const r = receiver();
    stripe.connect(r.fn);
    const { subscription, customer } = await stripe.checkout("acct_x", { email: "a@example.ch", subscription: { plan: "M" } });
    r.seen.length = 0;
    stripe.holdWebhooks();
    await stripe.renewSubscription(subscription!.id, { fails: true });
    expect(r.seen).toEqual([]);
    await stripe.releaseWebhooks("reverse");
    expect(r.seen[0]?.type).toBe("customer.subscription.updated");
    expect(r.seen.map((s) => s.type)).toContain("invoice.payment_failed");
    const [current] = await stripe.listSubscriptions("acct_x", customer.id);
    expect(current?.status).toBe("past_due");
  });
});
