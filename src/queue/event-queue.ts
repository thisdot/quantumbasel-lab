import type { StripeEvent } from "../stripe/types.js";

export interface QueuedEvent {
  event: StripeEvent;
  attempts: number;
  /** Epoch ms when the webhook was received. */
  enqueuedAt: number;
}

/**
 * The processing queue. Webhooks are acknowledged as soon as they are queued;
 * the worker drains the queue in batches. In production this was Redis; the
 * lab keeps it in memory with the same first-in, first-out behavior.
 */
export class EventQueue {
  private items: QueuedEvent[] = [];

  enqueue(event: StripeEvent, enqueuedAt: number): void {
    this.items.push({ event, attempts: 0, enqueuedAt });
  }

  /** Remove and return up to `max` items from the front. */
  take(max: number): QueuedEvent[] {
    return this.items.splice(0, max);
  }

  /** Put an item back at the end of the queue. */
  requeue(item: QueuedEvent): void {
    this.items.push(item);
  }

  size(): number {
    return this.items.length;
  }

  peekAll(): ReadonlyArray<QueuedEvent> {
    return this.items;
  }
}
