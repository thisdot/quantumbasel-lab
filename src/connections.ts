/**
 * Each merchant that installed the app connects one Stripe account to one
 * Mailchimp audience (list).
 */
export interface Connection {
  stripeAccount: string;
  merchantName: string;
  mailchimpListId: string;
  /** The merchant's industry, as they chose it when installing the app. */
  industry: "retail" | "health" | "services";
}

export class Connections {
  constructor(private readonly all: Connection[]) {}

  forAccount(stripeAccount: string): Connection | undefined {
    return this.all.find((c) => c.stripeAccount === stripeAccount);
  }

  list(): ReadonlyArray<Connection> {
    return this.all;
  }
}
