/**
 * What tests and scenarios can do with the lab's stand-ins for Stripe and
 * Mailchimp. The implementations live in fakes/ (not part of the app; don't
 * change them). Their API behavior is described in docs/vendors/.
 */
import type { MailchimpApi, Member } from "./mailchimp/types.js";
import type {
  CheckoutSession,
  PromotionsConsent,
  StripeApi,
  StripeCustomer,
  StripeEvent,
  Subscription,
  WebhookRequest,
  WebhookResponse,
} from "./stripe/types.js";

export interface CheckoutInput {
  email: string;
  name?: string;
  /** Pay as this existing customer. Without it Checkout creates a new customer, as it does for guests. */
  customer?: string;
  /**
   * The promotional-email checkbox. Leave undefined when the merchant
   * doesn't collect consent (the session's `consent` is then null).
   */
  promotions?: PromotionsConsent;
  /** In the smallest currency unit. Default 4500. */
  amount?: number;
  /** Default "chf". */
  currency?: string;
  /** Buy a subscription instead of a one-off purchase. */
  subscription?: { plan: string; trialDays?: number };
  /** false for a test-mode checkout. Default true. */
  livemode?: boolean;
}

export interface CheckoutResult {
  session: CheckoutSession;
  customer: StripeCustomer;
  subscription?: Subscription;
}

export interface LabStripe extends StripeApi {
  /** Send every webhook to this receiver (the app's webhook endpoint). */
  connect(receiver: (request: WebhookRequest) => Promise<WebhookResponse>): void;
  /** The endpoint's signing secret (whsec_…). Every webhook is signed with it. */
  readonly webhookSecret: string;

  // What merchants and their customers do. Each emits the matching webhooks.
  /** The merchant adds a customer in the Dashboard, by API or by import. */
  createCustomer(
    account: string,
    input: { email: string | null; name?: string; metadata?: Record<string, string>; livemode?: boolean },
  ): Promise<StripeCustomer>;
  updateCustomer(
    id: string,
    changes: { email?: string; name?: string; metadata?: Record<string, string> },
  ): Promise<StripeEvent>;
  deleteCustomer(id: string): Promise<void>;
  /** A buyer completes Stripe Checkout. */
  checkout(account: string, input: CheckoutInput): Promise<CheckoutResult>;
  /**
   * The next billing period starts and Stripe charges the subscription.
   * A trial ends the same way. `fails: true` means the card is declined.
   */
  renewSubscription(id: string, options?: { fails?: boolean }): Promise<void>;
  /** The customer cancels. At period end it keeps running until `endPeriod()`; otherwise it ends now. */
  cancelSubscription(id: string, options?: { atPeriodEnd?: boolean }): Promise<void>;
  /** The current period ends; subscriptions set to cancel at period end are canceled. */
  endPeriod(id: string): Promise<void>;
  pauseSubscription(id: string): Promise<void>;
  resumeSubscription(id: string): Promise<void>;
  /** Emit `count` events of a type the app doesn't use, such as charge.succeeded. */
  emitNoise(account: string, type?: string, count?: number): Promise<void>;

  // Delivery.
  /** Deliver an earlier event again with the same id, as Stripe does. */
  redeliver(eventId: string): Promise<WebhookResponse>;
  /** Hold webhooks instead of delivering them, until releaseWebhooks(). */
  holdWebhooks(): void;
  /** Deliver held webhooks, in the order they were created or reversed. */
  releaseWebhooks(order?: "created" | "reverse"): Promise<void>;
  deliveredEvents(): ReadonlyArray<StripeEvent>;
}

export interface RecordedCall {
  at: string;
  method: "GET" | "PUT" | "DELETE" | "POST";
  path: string;
  body?: unknown;
  status: number;
  error?: string;
}

export interface SentEmail {
  listId: string;
  to: string;
  kind: "campaign" | "opt_in_confirmation";
  subject: string;
  sentAt: string;
}

export interface LabMailchimpOptions {
  /** Requests allowed per rolling minute before 429s. Unlimited if unset. */
  requestsPerMinute?: number;
  /** Also append every request as JSON lines to this file. */
  recordTo?: string;
}

export interface LabMailchimp extends MailchimpApi {
  // What marketing and recipients do.
  /** Marketing sends a campaign to the audience. Returns who received it. */
  sendCampaign(listId: string, subject: string): string[];
  /** The person clicks the link in their opt-in confirmation email. */
  confirmOptIn(listId: string, email: string): void;
  /** The person clicks "unsubscribe" in a campaign email. */
  unsubscribe(listId: string, email: string): void;

  // Fault injection.
  /** Make the next `count` requests fail with `status` (default 429). */
  failNext(count: number, status?: number): void;
  /** Fail every request with `status` (default 503) until recover(). */
  startOutage(status?: number): void;
  recover(): void;

  // Evidence. None of these make or record a request.
  /** Read a member directly, including archived members. */
  peek(listId: string, email: string): Member | undefined;
  sentEmails(): ReadonlyArray<SentEmail>;
  /** Every request made so far, in order. */
  calls(): ReadonlyArray<RecordedCall>;
}
