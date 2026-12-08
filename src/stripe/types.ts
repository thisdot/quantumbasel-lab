/**
 * The parts of Stripe's API this app uses, simplified. See docs/vendors/stripe.md.
 */

export interface StripeCustomer {
  id: string;
  object: "customer";
  email: string | null;
  name: string | null;
  /** Unix seconds. */
  created: number;
  metadata: Record<string, string>;
}

/**
 * Checkout's promotional-email consent checkbox. `null` when the merchant
 * doesn't collect consent in Checkout.
 */
export type PromotionsConsent = "opt_in" | "opt_out" | null;

export interface CheckoutSession {
  id: string;
  object: "checkout.session";
  mode: "payment" | "subscription";
  status: "complete";
  /** The customer Checkout used or created. */
  customer: string;
  /** What the buyer typed into Checkout. */
  customer_details: { email: string; name: string | null };
  /** Only present when the merchant turned on consent collection. */
  consent: { promotions: PromotionsConsent } | null;
  /** In the smallest currency unit (rappen, cents). */
  amount_total: number;
  currency: string;
  /** Set when mode is "subscription". */
  subscription: string | null;
  /** Unix seconds. */
  created: number;
}

export type InvoiceStatus = "draft" | "open" | "paid" | "uncollectible" | "void";

export interface Invoice {
  id: string;
  object: "invoice";
  customer: string;
  customer_email: string | null;
  /** Set for subscription invoices. */
  subscription: string | null;
  status: InvoiceStatus;
  /** In the smallest currency unit. */
  amount_due: number;
  amount_paid: number;
  currency: string;
  /** How many times Stripe tried to collect payment. */
  attempt_count: number;
  status_transitions: { paid_at: number | null };
  /** Unix seconds. */
  created: number;
}

export type SubscriptionStatus =
  | "incomplete"
  | "trialing"
  | "active"
  | "past_due"
  | "unpaid"
  | "paused"
  | "canceled";

export interface Subscription {
  id: string;
  object: "subscription";
  customer: string;
  status: SubscriptionStatus;
  /** The plan's display name, e.g. "Espresso club, monthly". */
  plan: { nickname: string };
  /** True when the customer canceled but the subscription runs to the end of the period. */
  cancel_at_period_end: boolean;
  /** Unix seconds. */
  current_period_end: number;
  /** Unix seconds; null when there is no trial. */
  trial_end: number | null;
  canceled_at: number | null;
  /** Unix seconds. */
  created: number;
}

export interface StripeEvent<TObject = unknown> {
  /** Unique per event. Redeliveries reuse the same id. */
  id: string;
  object: "event";
  type: string;
  /** Unix seconds when the event happened. */
  created: number;
  /** The connected account (merchant) the event belongs to. */
  account: string;
  /** false for test-mode events (the merchant trying things out). */
  livemode: boolean;
  data: {
    object: TObject;
    /** On *.updated events: the previous values of the fields that changed. */
    previous_attributes?: Partial<TObject>;
  };
}

export interface WebhookRequest {
  headers: Record<string, string>;
  body: string;
}

export interface WebhookResponse {
  status: number;
  body?: string;
}

/** The Stripe API calls the app makes. One HTTP request each in production. */
export interface StripeApi {
  /** GET /v1/customers/{id} (on the connected account). */
  retrieveCustomer(account: string, id: string): Promise<StripeCustomer | undefined>;
  /** GET /v1/subscriptions/{id} (on the connected account). */
  retrieveSubscription(account: string, id: string): Promise<Subscription | undefined>;
  /** GET /v1/subscriptions?customer={id}&status=all. The real API pages; the lab returns all. */
  listSubscriptions(account: string, customerId: string): Promise<Subscription[]>;
}
