import { HOUR, MINUTE } from "../clock.js";
import { BIKES, COFFEE, type LabEnvironment } from "../lab-environment.js";

export interface Scenario {
  name: string;
  description: string;
  /** Mailchimp requests per minute for this run. Default 60. */
  mailchimpRequestsPerMinute?: number;
  run(env: LabEnvironment): Promise<void>;
}

const names = [
  "Anna Meier", "Luca Rossi", "Sophie Keller", "Noah Weber", "Mia Schmid", "Leon Huber",
  "Lina Fischer", "Elias Brunner", "Emma Baumann", "Jonas Graf", "Laura Frei", "David Moser",
];

export function person(i: number) {
  const name = names[i % names.length]!;
  const n = Math.floor(i / names.length);
  return { name, email: `${name.replace(" ", ".").toLowerCase()}${n || ""}@example.ch` };
}

export const scenarios: Scenario[] = [
  {
    name: "checkout",
    description:
      "Three people buy coffee at Rheinhafen Coffee Roasters: one ticks the newsletter box, one doesn't, and one is a returning customer who unsubscribed last month. Then the weekly newsletter goes out.",
    async run(env) {
      const returning = person(2);
      await env.stripe.checkout(COFFEE.stripeAccount, { ...returning, promotions: "opt_in" });
      await env.advance(10 * MINUTE);
      env.mailchimp.unsubscribe(COFFEE.mailchimpListId, returning.email);

      await env.stripe.checkout(COFFEE.stripeAccount, { ...person(0), promotions: "opt_in" });
      await env.stripe.checkout(COFFEE.stripeAccount, { ...person(1), promotions: "opt_out" });
      await env.stripe.checkout(COFFEE.stripeAccount, { ...returning, promotions: "opt_in" });
      await env.advance(30 * MINUTE);

      const recipients = env.mailchimp.sendCampaign(COFFEE.mailchimpListId, "New roast: Ethiopia Guji");
      for (const [who, p, ticked] of [
        ["ticked the box", person(0), "yes"],
        ["left it unticked", person(1), "no"],
        ["unsubscribed, ticked it again", returning, "yes"],
      ] as const) {
        const status = env.mailchimp.peek(COFFEE.mailchimpListId, p.email)?.status ?? "not in Mailchimp";
        console.log(
          `${p.email.padEnd(28)} ${who.padEnd(30)} ticked: ${ticked.padEnd(3)} status: ${status.padEnd(13)} got newsletter: ${recipients.includes(p.email) ? "YES" : "no"}`,
        );
      }
      console.log("emails sent:", env.mailchimp.sentEmails().filter((e) => e.kind !== "campaign").map((e) => `${e.kind} -> ${e.to}`));
    },
  },
  {
    name: "subscriptions",
    description:
      "Rheinhafen Coffee's espresso club: a trial that converts, a renewal whose card is declined, a cancellation at period end and a paused subscription.",
    async run(env) {
      const plan = { plan: "Espresso club, monthly" };
      const trial = await env.stripe.checkout(COFFEE.stripeAccount, { ...person(3), promotions: "opt_in", subscription: { ...plan, trialDays: 14 } });
      const declined = await env.stripe.checkout(COFFEE.stripeAccount, { ...person(4), promotions: "opt_in", subscription: plan });
      const leaving = await env.stripe.checkout(COFFEE.stripeAccount, { ...person(5), promotions: "opt_in", subscription: plan });
      const pausing = await env.stripe.checkout(COFFEE.stripeAccount, { ...person(6), promotions: "opt_in", subscription: plan });
      await env.advance(10 * MINUTE);

      await env.stripe.renewSubscription(trial.subscription!.id);
      await env.stripe.renewSubscription(declined.subscription!.id, { fails: true });
      await env.stripe.cancelSubscription(leaving.subscription!.id, { atPeriodEnd: true });
      await env.stripe.pauseSubscription(pausing.subscription!.id);
      await env.advance(10 * MINUTE);

      for (const r of [trial, declined, leaving, pausing]) {
        const [sub] = await env.stripe.listSubscriptions(COFFEE.stripeAccount, r.customer.id);
        const member = env.mailchimp.peek(COFFEE.mailchimpListId, r.customer.email!);
        console.log(
          `${r.customer.email!.padEnd(26)} Stripe: ${`${sub?.status}${sub?.cancel_at_period_end ? " (cancels at period end)" : ""}`.padEnd(32)} Mailchimp: ${member?.status} tags=${JSON.stringify(member?.tags)} LAST_PAID_AT=${member?.merge_fields.LAST_PAID_AT ?? "-"}`,
        );
      }
    },
  },
  {
    name: "black-friday",
    description:
      "Jura Bikes' Black Friday sale: 1,200 checkouts in an hour while Mailchimp rate-limits. A few orders were staff testing with made-up emails, and a Rheinhafen Coffee customer buys in the middle of it.",
    mailchimpRequestsPerMinute: 30,
    async run(env) {
      for (let i = 0; i < 1200; i++) {
        const p = person(i);
        // Orders 37, 451 and 988 were staff testing the shop in live mode.
        const email = [37, 451, 988].includes(i) ? `test${i}@test.com` : p.email;
        await env.stripe.checkout(BIKES.stripeAccount, { name: p.name, email, promotions: "opt_in", amount: 89_000 });
        if (i % 60 === 59) await env.advance(MINUTE);
      }
      const anna = await env.stripe.checkout(COFFEE.stripeAccount, { ...person(0), promotions: "opt_in" });
      const annaQueuedAt = env.clock.now();
      let annaWaited = "still waiting after 6 hours";
      for (let m = 1; m <= 6 * 60; m++) {
        await env.advance(MINUTE);
        if (env.mailchimp.peek(COFFEE.mailchimpListId, anna.customer.email!)) {
          annaWaited = `${Math.round((env.clock.now() - annaQueuedAt) / MINUTE)} minutes`;
          break;
        }
      }
      await env.advance(2 * HOUR);

      const subscribed = Array.from({ length: 1200 }, (_, i) => person(i).email).filter(
        (email, i) => ![37, 451, 988].includes(i) && env.mailchimp.peek(BIKES.mailchimpListId, email)?.status === "subscribed",
      ).length;
      console.log(`Jura Bikes buyers who ticked the box: 1197 real + 3 test orders, subscribed in Mailchimp: ${subscribed}`);
      console.log(`Rheinhafen Coffee buyer waited ${annaWaited} to reach Mailchimp`);
      console.log(`webhooks received: ${env.stripe.deliveredEvents().length}`);
      console.log(`Mailchimp 429 responses: ${env.mailchimp.calls().filter((c) => c.status === 429).length}`);
      console.log(`queue left: ${env.app.queue.size()}, alerts fired: ${env.app.alerts.fired().length}`);
    },
  },
];
