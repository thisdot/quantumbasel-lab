import { FakeClock, MINUTE } from "./clock.js";
import { createApp, type App } from "./app.js";
import { Connections, type Connection } from "./connections.js";
import { FakeMailchimp } from "../fakes/mailchimp.js";
import { FakeStripe } from "../fakes/stripe.js";
import type { LabMailchimp, LabMailchimpOptions, LabStripe } from "./lab-interfaces.js";
import { createAlertSink } from "./observability/alerts.js";
import { createLogger } from "./observability/logger.js";

/** The three merchants that use the app in the lab. */
export const COFFEE: Connection = {
  stripeAccount: "acct_rheinhafen_coffee",
  merchantName: "Rheinhafen Coffee Roasters",
  mailchimpListId: "list_coffee",
  industry: "retail",
};
export const BIKES: Connection = {
  stripeAccount: "acct_jura_bikes",
  merchantName: "Jura Bikes",
  mailchimpListId: "list_bikes",
  industry: "retail",
};
export const PHARMACY: Connection = {
  stripeAccount: "acct_rhein_apotheke",
  merchantName: "Rhein-Apotheke Basel",
  mailchimpListId: "list_apotheke",
  industry: "health",
};

export interface LabEnvironment {
  clock: FakeClock;
  stripe: LabStripe;
  mailchimp: LabMailchimp;
  app: App;
  /** Move time forward, running due jobs once per simulated minute. */
  advance(ms: number): Promise<void>;
}

/**
 * The whole system in one process: fake clock, fake Stripe, fake Mailchimp
 * and the real app, with Stripe webhooks delivered straight to the app.
 */
export function createLabEnvironment(
  options: {
    start?: Date;
    mailchimp?: LabMailchimpOptions;
    logFile?: string;
    alertsFile?: string;
  } = {},
): LabEnvironment {
  const clock = new FakeClock(options.start);
  const stripe = new FakeStripe(clock);
  const mailchimp = new FakeMailchimp(clock, options.mailchimp);
  const app = createApp({
    clock,
    stripe,
    mailchimp,
    connections: new Connections([COFFEE, BIKES, PHARMACY]),
    webhookSecret: stripe.webhookSecret,
    logger: createLogger(clock, options.logFile),
    alerts: createAlertSink(clock, options.alertsFile),
  });
  stripe.connect((request) => app.handleStripeWebhook(request));

  return {
    clock,
    stripe,
    mailchimp,
    app,
    async advance(ms: number) {
      const end = clock.now() + ms;
      await app.runDueJobs();
      while (clock.now() < end) {
        clock.advance(Math.min(MINUTE, end - clock.now()));
        await app.runDueJobs();
      }
    },
  };
}
