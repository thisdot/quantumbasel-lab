import type { Connection } from "../connections.js";
import type { MailchimpApi } from "../mailchimp/types.js";
import type { Logger } from "../observability/logger.js";
import type { Metrics } from "../observability/metrics.js";
import type { CheckoutSession, Invoice, StripeCustomer } from "../stripe/types.js";

export interface SyncDeps {
  mailchimp: MailchimpApi;
  logger: Logger;
  metrics: Metrics;
}

function nameFields(name: string | null) {
  const [first, ...rest] = (name ?? "").trim().split(/\s+/);
  return { FNAME: first ?? "", LNAME: rest.join(" ") };
}

/** Adds or updates a Stripe customer as a member of the merchant's audience. */
export async function syncCustomer(customer: StripeCustomer, connection: Connection, deps: SyncDeps): Promise<void> {
  // Customers without a usable email can't be in an audience. Nothing to sync.
  if (!customer.email || !customer.email.includes("@")) return;

  await deps.mailchimp.setMember(connection.mailchimpListId, {
    email_address: customer.email,
    status_if_new: "subscribed",
    merge_fields: { ...nameFields(customer.name), STRIPE_ID: customer.id },
  });
  deps.metrics.increment("sync.customer.upserted");
  deps.logger.info("sync.customer.upserted", { account: connection.stripeAccount, customerId: customer.id });
}

/** A completed Checkout: make sure the buyer is in the audience. */
export async function syncCheckout(session: CheckoutSession, connection: Connection, deps: SyncDeps): Promise<void> {
  const email = session.customer_details.email;
  if (!email || !email.includes("@")) return;

  await deps.mailchimp.setMember(connection.mailchimpListId, {
    email_address: email,
    status_if_new: "subscribed",
    merge_fields: { ...nameFields(session.customer_details.name), STRIPE_ID: session.customer },
  });
  deps.metrics.increment("sync.checkout.upserted");
  deps.logger.info("sync.checkout.upserted", {
    account: connection.stripeAccount,
    customerId: session.customer,
    sessionId: session.id,
  });
}

/** A paid invoice: record when the customer last paid. */
export async function recordPayment(invoice: Invoice, connection: Connection, deps: SyncDeps): Promise<void> {
  if (!invoice.customer_email || !invoice.status_transitions.paid_at) return;

  await deps.mailchimp.setMember(connection.mailchimpListId, {
    email_address: invoice.customer_email,
    status_if_new: "subscribed",
    merge_fields: {
      LAST_PAID_AT: new Date(invoice.status_transitions.paid_at * 1000).toISOString().slice(0, 10),
    },
  });
  deps.metrics.increment("sync.payment.recorded");
  deps.logger.info("sync.payment.recorded", {
    account: connection.stripeAccount,
    customerId: invoice.customer,
    invoiceId: invoice.id,
  });
}
