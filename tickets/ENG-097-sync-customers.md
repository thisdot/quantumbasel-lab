---
id: ENG-097
title: Sync Stripe customers and buyers to Mailchimp
status: done
type: feature
created: 2026-07-03
---

When a customer is created or updated in Stripe, or someone completes Checkout, add or update them in the merchant's Mailchimp audience with first name, last name and Stripe customer id (`FNAME`, `LNAME`, `STRIPE_ID`). When an invoice is paid, set `LAST_PAID_AT` so merchants can segment by recent buyers.

Done in `src/sync/customer-sync.ts` and `src/queue/worker.ts`.
