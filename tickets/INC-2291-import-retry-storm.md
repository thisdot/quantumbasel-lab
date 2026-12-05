---
id: INC-2291
title: Retry storm during the March import
status: closed
type: incident
created: 2026-03-19
---

## What happened

A merchant migrated ~3,000 customers into Stripe through the API in one go. Mailchimp rate-limited us with 429s. The worker requeued every rate-limited event, which kept us over the limit, so the queue spun on the same events for about two hours and every merchant's sync stalled.

## Fix

The worker now drops events that fail with a 429 instead of requeueing them. Customers come back the next time Stripe sends an event for them.

## Follow-ups

- [ ] Alerting on sync failures (not done)
