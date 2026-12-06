# Plan: first purchase date

Spec: [spec.md](spec.md). How we build it against this code. Tests come first and must fail on today's code (agent-proof).

## Files to change, in order

1. **`src/observability/failure-rate-alert.ts`** (new). A small tracker: `record(ok: boolean)` keeps attempt timestamps from `Clock` in a rolling 15-minute window and fires once per incident through the `AlertSink`: more than 5%, at least 20 attempts, re-armed after a full window at or under 5% (R15). It's generic so ENG-121 can reuse it (D8).
2. **`src/sync/first-purchase.ts`** (new). It holds everything the feature does:
   - `purchaseFromEvent(event)`: returns `{ account, email, date, customerId, eventId }` or `null`, following R2/R3: live mode only, amount > 0, Checkout dated by `event.created` and invoice by `paid_at`, `YYYY-MM-DD` UTC, email must contain `@`.
   - `FirstPurchaseRecorder`, built with `mailchimp`, `jobs`, `logger`, `metrics`, the alert tracker, `connections` and the feature flag:
     - `afterUpsert(purchase, member)`: compares against `member.merge_fields.FIRST_PURCHASE_AT` (R4/R5). If a write is needed, it sends one `setMember` with only `FIRST_PURCHASE_AT`, `status_if_new: "transactional"` and no `status` (R6/R8). It catches its own errors so the worker never requeues or drops the event because of the date: 429/5xx → `scheduleRetry`, other 4xx → `failed` (R11).
     - `scheduleRetry(purchase, attempt)`: keeps a `Set` of event ids with a pending retry for dedup (R9) and calls `jobs.schedule("first-purchase-retry", delay, …)` with delays of 1, 2, 4, 8 and 16 minutes. Each run checks the flag (R17), then `getMember`. A missing member counts as a failed attempt with reason `member_missing` (R10). Otherwise it repeats the compare and write. After the fifth retry fails, it logs `failed` (R12).
     - Enabled only when the flag is on and `connection.industry !== "health"` (R16).
     - Every attempt calls the tracker and bumps `.attempts` / `.attempt_failures`. Logs follow R13 with ids only, never `email`.
3. **`src/sync/customer-sync.ts`**: `syncCheckout` and `recordPayment` return the `Member` that `setMember` already returns. Requests, fields and status stay as they are (R7; the ENG-118 behavior is left alone).
4. **`src/queue/worker.ts`**: `WorkerDeps` gains the `recorder`. For `checkout.session.completed` and `invoice.paid`, `processEvent` takes `purchaseFromEvent(event)` and, after the upsert, calls `recorder.afterUpsert(purchase, member)`. In `processBatch`'s catch, when the failed event is a purchase and the error is a `MailchimpError` 429 or 5xx, call `recorder.scheduleRetry(purchase)` before the existing drop/requeue logic, which stays unchanged.
5. **`src/app.ts`**: `AppDeps` gains optional `features?: { firstPurchaseDate?: boolean }` (default `true`). `App` exposes a mutable `features` object as the kill switch (R17). Build the tracker and recorder here and pass them to `processBatch`. The `createApp()` signature stays compatible.
6. **`src/lab-environment.ts`**: pass an optional `features` through to `createApp`, so tests can run a baseline with the feature off (AC-11, AC-19, AC-20).
7. **`test/first-purchase.test.ts`** (new) and **`test/failure-rate-alert.test.ts`** (new). See the table below.
8. **`src/scenarios/index.ts`**: add a `first-purchase` scenario. A first-time coffee buyer; a returning guest buying again two days later; a reversed-order pair; a trial subscriber whose first paid renewal comes later; a test-mode buyer; and a pharmacy buyer. Then one line per person with `FIRST_PURCHASE_AT` and status, using only `env.stripe`, `env.advance` and `env.mailchimp.peek`.
9. **`docs/architecture.md`**: add `FIRST_PURCHASE_AT` to the customer-sync row and mention the retry schedule.

## Acceptance criteria → tests

All of these live in `test/first-purchase.test.ts` against `createLabEnvironment()`, unless the row says otherwise. "Date requests" = `env.mailchimp.calls()` filtered to bodies containing `FIRST_PURCHASE_AT`.

| AC | Test name | How |
| --- | --- | --- |
| AC-1 | `AC-1: records the date of a first one-off purchase` | Start `2026-12-08T09:00Z`, Coffee checkout 4500, advance, `peek` → `2026-12-08`. |
| AC-2 | `AC-2: a returning guest's later purchase keeps the first date` | Second checkout (no `customer`) +2 days; value unchanged; no new date request. |
| AC-3 | `AC-3: a redelivered purchase event makes no date request` | `redeliver` the `checkout.session.completed` id from `deliveredEvents()`. |
| AC-4 | `AC-4: out-of-order purchases keep the earliest date` | `holdWebhooks`, checkout day 1, `clock.advance` 2 days, checkout, `releaseWebhooks("reverse")`, advance. |
| AC-5 | `AC-5: email letter case maps to one member` | Mixed-case then lower-case email. |
| AC-6 | `AC-6: a free trial is not a purchase; the first paid renewal is` | `subscription: { trialDays: 14 }`; no field; advance 14 days, `renewSubscription`; renewal date. |
| AC-7 | `AC-7: a paid subscription checkout records one date` | No trial; ≤ 1 date request across both events. |
| AC-8 | `AC-8: test-mode purchases are ignored` | `livemode: false`, then live next day. |
| AC-9 | `AC-9: a zero-amount checkout is not a purchase` | `amount: 0`. |
| AC-10 | `AC-10: recording the date never changes status` | `createCustomer` (member, no date) + advance, `mailchimp.unsubscribe`, then checkout with `opt_in` and with `opt_out` (two people): `peek` status `unsubscribed`, date set; date request body has no `status` and `status_if_new` = `transactional`; `sentEmails()` has no new opt-in from the date path. |
| AC-11 | `AC-11: at most one extra request for a first-time buyer, none for a returning one` | Same script on two envs, `features: { firstPurchaseDate: false }` vs on; compare `calls().length` (+1, then +0). |
| AC-12 | `AC-12: a rate-limited date write is retried with backoff` | Process `customer.created` and the upsert, then `failNext(1, 429)` aimed at the date write (deliver with `holdWebhooks` so the checkout event runs in its own batch); no date request within 59 s; recorded after 1 minute; log order `retry_scheduled` → `recorded`. |
| AC-13 | `AC-13: a rate-limited purchase sync still records the date later` | `createCustomer` + advance; `startOutage(429)`; checkout with `customer`; advance 1 min; `recover()`; advance 31 min → date set. |
| AC-14 | `AC-14: gives up after five retries and logs a warning` | `startOutage(503)` for 40 min; retry times from date-request timestamps = +1, +2, +4, +8, +16; one warn `sync.first_purchase.failed` with the fields; `metrics.get("sync.first_purchase.failed") === 1`. |
| AC-15 | `AC-15: the date path never creates a missing member` | `startOutage(429)` over a new buyer's whole checkout, recover; no date `PUT` for that email; `failed` with `member_missing`. |
| AC-16 | `AC-16: a 400 on the date write is not retried` | `failNext(1, 400)` aimed as in AC-12; exactly one date request; warn with the title. |
| AC-17 | `AC-17: no feature log line contains an email` | Runs AC-1/2/12/14/15 scripts; every `logger.entries()` with `msg` starting `sync.first_purchase.` has no value matching `/@/`. |
| AC-18 | `test/failure-rate-alert.test.ts`: `AC-18: fires once per incident above 5% with at least 20 attempts` (plus `AC-18: no alert under 20 attempts`, `AC-18: re-arms after a clean window`) | Unit tests on the tracker with `FakeClock` and an in-memory `AlertSink`. Also in `first-purchase.test.ts`: `AC-18: a burst of failed date writes fires one alert`: 25 first-time buyers, `startOutage(503)` across their date writes; `app.alerts.fired()` has exactly one `sync.first_purchase.failing`. |
| AC-19 | `AC-19: health merchants get no first purchase date` | Pharmacy checkout; no field; call count equals the flag-off baseline. |
| AC-20 | `AC-20: the kill switch stops writes and pending retries` | Flag off from the start: no date requests. Then a pending retry (as in AC-12) followed by `app.features.firstPurchaseDate = false`: still no date request after 31 min. |
| AC-21 | `AC-21: merchant-set values: earlier kept, invalid left alone, later replaced` | Pre-seed with `env.mailchimp.setMember(... merge_fields: { FIRST_PURCHASE_AT })` (allowed: a `MailchimpApi` call as the merchant). Three members. |
| AC-22 | `AC-22: each merchant's audience keeps its own date` | Coffee day 1, Bikes day 3. |
| AC-23 | Existing `test/*.test.ts` and `npm run ci` | Unchanged expectations; run `npm run ci` and keep `ci/last-run.json`. |

**Manual check (no test can do it):** Q1/Q4. Legal's confirmation and provisioning the merge field in real audiences happen outside the lab. The PR is blocked on the reviewer recording Legal's answer.

## Untouched

- `fakes/`, `trainer/`, `gates/`, and existing test expectations.
- **Follow-ups from the spec stay as they are:** `status_if_new: "subscribed"` in `syncCustomer`/`syncCheckout`/`recordPayment` (ENG-118); the worker's 429 drop rule and its debug-level log (INC-2291, ENG-121/124); the missing `livemode` check for the rest of the sync; the missing email check in `recordPayment`; no backfill.
- Webhook handling (`src/webhooks/`), the queue (`src/queue/event-queue.ts`), batch size and rate, `src/connections.ts` (no per-merchant settings added, D9), and the workflow action.
