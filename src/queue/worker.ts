import type { Connections } from "../connections.js";
import { MailchimpError } from "../mailchimp/types.js";
import type { CheckoutSession, Invoice, StripeCustomer, StripeEvent } from "../stripe/types.js";
import { recordPayment, syncCheckout, syncCustomer, type SyncDeps } from "../sync/customer-sync.js";
import type { EventQueue } from "./event-queue.js";

export const BATCH_SIZE = 100;
export const MAX_ATTEMPTS = 3;

export interface WorkerDeps extends SyncDeps {
  queue: EventQueue;
  connections: Connections;
}

/**
 * Takes up to BATCH_SIZE events off the queue and processes them in order.
 * Runs every minute from the job scheduler.
 */
export async function processBatch(deps: WorkerDeps): Promise<number> {
  const batch = deps.queue.take(BATCH_SIZE);
  for (const item of batch) {
    try {
      await processEvent(item.event, deps);
      deps.metrics.increment("queue.event.processed");
    } catch (error) {
      // INC-2291: requeueing rate-limited events kept the audience saturated
      // during the March import. Drop them; the customer's next event syncs them.
      if (error instanceof MailchimpError && error.status === 429) {
        deps.logger.debug("queue.event.rate_limited", { eventId: item.event.id });
        continue;
      }
      item.attempts += 1;
      if (item.attempts < MAX_ATTEMPTS) {
        deps.queue.requeue(item);
      } else {
        deps.logger.warn("queue.event.dropped", { eventId: item.event.id, error: String(error) });
      }
    }
  }
  return batch.length;
}

async function processEvent(event: StripeEvent, deps: WorkerDeps): Promise<void> {
  const connection = deps.connections.forAccount(event.account);
  if (!connection) return;

  switch (event.type) {
    case "customer.created":
    case "customer.updated":
      await syncCustomer(event.data.object as StripeCustomer, connection, deps);
      return;
    case "checkout.session.completed":
      await syncCheckout(event.data.object as CheckoutSession, connection, deps);
      return;
    case "invoice.paid":
      await recordPayment(event.data.object as Invoice, connection, deps);
      return;
    case "customer.deleted":
      // Deleted Stripe customers stay in Mailchimp; merchants clean up there.
      return;
  }
  deps.metrics.increment("queue.event.ignored");
}
