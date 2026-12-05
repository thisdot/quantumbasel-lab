import type { Clock } from "../clock.js";
import type { Connections } from "../connections.js";
import type { Logger } from "../observability/logger.js";
import type { Metrics } from "../observability/metrics.js";
import type { EventQueue } from "../queue/event-queue.js";
import type { StripeEvent, WebhookRequest, WebhookResponse } from "../stripe/types.js";
import { verifyStripeSignature } from "./signature.js";

/**
 * POST /webhooks/stripe
 *
 * Stripe expects a 2xx quickly, so the handler checks the signature, queues
 * the event and returns; the worker does the real work.
 */
export async function handleStripeWebhook(
  request: WebhookRequest,
  deps: {
    clock: Clock;
    queue: EventQueue;
    connections: Connections;
    webhookSecret: string;
    logger: Logger;
    metrics: Metrics;
  },
): Promise<WebhookResponse> {
  if (!verifyStripeSignature(request.body, request.headers["stripe-signature"], deps.webhookSecret, deps.clock.now())) {
    deps.metrics.increment("webhook.bad_signature");
    deps.logger.warn("webhook.bad_signature", {});
    return { status: 400, body: "invalid signature" };
  }

  let event: StripeEvent;
  try {
    event = JSON.parse(request.body) as StripeEvent;
  } catch {
    return { status: 400, body: "invalid JSON" };
  }

  if (!deps.connections.forAccount(event.account)) {
    deps.logger.info("webhook.unknown_account", { eventId: event.id, account: event.account });
    return { status: 200 };
  }

  deps.queue.enqueue(event, deps.clock.now());
  deps.metrics.increment("webhook.queued");
  deps.logger.debug("webhook.queued", { eventId: event.id, type: event.type, account: event.account });
  return { status: 200 };
}
