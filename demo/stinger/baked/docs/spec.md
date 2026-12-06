# Spec: first purchase date

> Merchants want to find first-time buyers in Mailchimp: record the date of each person's first purchase.

Intent: [intent.md](intent.md). No ticket. Written unattended: choices the repo doesn't settle are under [Decisions for the reviewer](#decisions-for-the-reviewer).

## Constraints that apply

| Constraint | Source | What it means here |
| --- | --- | --- |
| Consent rules: only a ticked box is consent; others are transactional; unsubscribed people stay unsubscribed and are never archived | [marketing-consent policy](../../ops/policies/marketing-consent.md), SUP-4471, SUP-4485, SUP-4502 | Recording a date must never change a member's status, send an opt-in email, or archive anyone. |
| One person can be several Stripe customers; Mailchimp keys members by lowercased email | [stripe.md](../../docs/vendors/stripe.md), [mailchimp.md](../../docs/vendors/mailchimp.md) | "Person" = email within one merchant's audience. |
| Webhooks repeat and arrive out of order | [stripe.md § Delivery guarantees](../../docs/vendors/stripe.md#delivery-guarantees) | The stored date is the minimum seen, not the last written. |
| Mailchimp: 429s, transient 5xx, permanent 400s; no `Retry-After` | [mailchimp.md § Rate limits](../../docs/vendors/mailchimp.md#rate-limits-and-errors) | Every request this feature makes has a failure behavior (below). |
| No tight retry loops | [INC-2291](../../tickets/INC-2291-import-retry-storm.md) | Retries back off, starting at one minute. |
| Failure-rate alerting, one per incident; failed work visible and retryable | [alerting standard](../../ops/runbooks/alerting.md) | Alert on this feature's write failures; failures logged above debug. |
| All time through `Clock` | CLAUDE.md | Backoff and alert windows use app time. |
| The app can't list a customer's past payments from Stripe | [stripe.md § API calls](../../docs/vendors/stripe.md#api-calls-the-app-can-make) | No backfill; the app knows only purchases it receives events for. |

## Requirements

### What is recorded

- **R1. Field.** For each person who makes a purchase, the app keeps a merge field `FIRST_PURCHASE_AT` on their member in that merchant's audience. The value is a `YYYY-MM-DD` date in UTC, the same format as `LAST_PAID_AT`.
- **R2. What counts as a purchase.** These count, and nothing else does:
  - a live-mode (`livemode: true`) `checkout.session.completed` with `amount_total > 0`, dated by the event's `created` time (when the buyer paid);
  - a live-mode `invoice.paid` with `amount_paid > 0` and a `paid_at`, dated by `status_transitions.paid_at`.

  Not purchases: test-mode events, a free-trial Checkout (`amount_total: 0`), a `0` invoice, and a zero-amount one-off Checkout (D4).
- **R3. Person.** A purchase is attributed to the email on it: `customer_details.email` for a Checkout, `customer_email` for an invoice. Purchases by different Stripe customers with the same email (in any letter case) land on the same member. Each merchant's audience keeps its own date. A purchase with no email, or an email without `@`, is skipped and counted as `skipped`.
- **R4. Earliest wins.** After any purchase is processed, `FIRST_PURCHASE_AT` holds the earliest purchase date among the stored value and that purchase. The date never moves later. Repeated, redelivered and out-of-order events leave the same final value as in-order delivery.
- **R5. Values already in Mailchimp.** A valid `YYYY-MM-DD` already stored (including one a merchant typed in) takes part in R4 like any other date. A stored value that isn't a valid date is left untouched: nothing is written, and the purchase is logged and counted as `skipped` with reason `invalid_existing_value` (D5).

### What must not change

- **R6. No status side effects.** Recording a date never changes a member's status, never sends an opt-in confirmation, never archives, and never adds a member to the audience that the existing purchase sync didn't add. A date-only write requests no status change, and names `transactional` as the status if Mailchimp were to treat the member as new, so not even a race can subscribe someone. What the existing purchase sync does with status is unchanged by this spec; see the follow-ups.
- **R7. Existing fields.** `FNAME`, `LNAME`, `STRIPE_ID` and `LAST_PAID_AT` are written exactly as before.
- **R8. Request budget.** Per purchase event, the app makes at most **one** Mailchimp request more than it does today, and **none** more when the stored date is already the same or earlier. (The existing purchase sync's response already shows the stored value, so no extra read is needed in the normal path.) A retry (R9) costs at most one read and one write.

### When Mailchimp fails

- **R9. Transient failures (429, 5xx).** If a purchase's date isn't recorded because a Mailchimp request failed with 429 or 5xx (the date write itself, or the existing purchase sync request before it), the app retries recording that date later, on its own schedule:
  - attempts at 1, 2, 4, 8 and 16 minutes after the failure (5 retries, about 31 minutes), each one first re-reading the member and applying R4/R5;
  - at most one pending retry per purchase event, so redeliveries and requeues don't multiply them;
  - this doesn't change how the worker treats the rest of the event (INC-2291's drop rule stays; see the follow-ups).
- **R10. Member not there.** A retry that finds no member, or an archived one, writes nothing and counts as a failed attempt (reason `member_missing`). The date write never creates or re-adds a member (R6).
- **R11. Permanent failures (400 and other 4xx).** Not retried. Logged and counted as `failed` with Mailchimp's title and detail.
- **R12. Giving up.** When the last retry fails, the purchase is logged and counted as `failed` with the reason from the last attempt.

### How we'd know it broke

- **R13. Logs.** Every outcome is a structured log line under `sync.first_purchase.*`: `recorded` and `unchanged` at info; `retry_scheduled` and `skipped` at info; `failed` at **warn**. Each line carries `account`, `customerId`, `eventId` and the purchase date; `failed` also carries `reason` and `attempts`. **No email address appears in any log line** (the existing sync logs ids only).
- **R14. Counters.** `sync.first_purchase.recorded`, `.unchanged`, `.skipped`, `.retry_scheduled`, `.failed`, plus `.attempts` and `.attempt_failures` (one per date write or retry attempt, and per attempt that got an error) as the alert's inputs.
- **R15. Alert.** Following the alerting standard: when more than 5% of date-write attempts fail over a rolling 15-minute window that holds at least 20 attempts, fire one `sync.first_purchase.failing` alert (severity `warning`) saying failures/attempts in the window and where to look (`sync.first_purchase.failed` log lines and the counters). No second alert fires while the rate stays above the threshold. The incident ends once the rate has stayed at or under 5% for a full 15-minute window; after that a new alert can fire.

### Who gets it

- **R16. Rollout.** On for every merchant whose industry is `retail` or `services` when deployed. **Off for `health` merchants** until Legal confirms (D2). For merchants without the feature, nothing changes: no `FIRST_PURCHASE_AT`, no extra requests, no `sync.first_purchase.*` log lines or counters.
- **R17. Kill switch.** One app-wide setting turns the feature off. When off: no date reads or writes, pending retries write nothing, and everything else syncs as today.

## Design (behavior)

For each purchase event (R2), after the existing sync has upserted the buyer:

1. Work out the purchase date (R2) and the stored value from the member Mailchimp returned.
2. Stored value missing or later: write only `FIRST_PURCHASE_AT` (R6). Same or earlier: write nothing (`unchanged`). Not a valid date: write nothing (`skipped`, R5).
3. If any request on this path failed with 429/5xx, hand the purchase (account, email, date, event id) to the retry schedule (R9). Retries re-read the member and repeat step 2.

Every date-write attempt feeds the alert window (R15). The worker processes events one at a time, and retries run from the same in-process scheduler, so the read-compare-write for one member doesn't race with itself in this app (assumption A1).

## Acceptance criteria

All in the lab environment (fake Stripe, Mailchimp and clock). "Date requests" means recorded Mailchimp requests whose body sets `FIRST_PURCHASE_AT`.

| Id | Given / when | Then |
| --- | --- | --- |
| AC-1 | A live one-off Checkout of 45.00 CHF at Rheinhafen Coffee on 2026-12-08 | The member's `FIRST_PURCHASE_AT` is `2026-12-08`. |
| AC-2 | The same email buys again as a new guest customer two days later | `FIRST_PURCHASE_AT` stays `2026-12-08`, and the second purchase makes no date request. |
| AC-3 | The first purchase's `checkout.session.completed` is redelivered (same id) | No date request; the value is unchanged. |
| AC-4 | Two purchases on 2026-12-08 and 2026-12-10, webhooks held and released in reverse order | `FIRST_PURCHASE_AT` is `2026-12-08`. |
| AC-5 | `Anna.Meier@example.ch` buys on day 1, `anna.meier@example.ch` on day 2 | One member, `FIRST_PURCHASE_AT` = day 1. |
| AC-6 | A subscription Checkout with a 14-day trial; later the trial ends and the first paid renewal succeeds | No `FIRST_PURCHASE_AT` after the Checkout; after the renewal, it is the renewal's date. |
| AC-7 | A subscription Checkout paid at once (no trial) | `FIRST_PURCHASE_AT` is that day; across the Checkout and its `invoice.paid`, at most one date request. |
| AC-8 | A test-mode Checkout, then a live one a day later | Nothing after the test-mode Checkout; then the live date. |
| AC-9 | A live one-off Checkout with `amount: 0` | No `FIRST_PURCHASE_AT`. |
| AC-10 | A buyer who is `unsubscribed` buys (ticked box or not) | Still `unsubscribed`, date recorded; the date request carries no `status`, and no opt-in email is sent by it. |
| AC-11 | A first-time buyer; then a returning buyer whose date is already earlier | Mailchimp request counts are those of the same run without the feature, plus exactly one for the first-time buyer and zero for the returning one. |
| AC-12 | Mailchimp returns 429 to the date write, then recovers | No retry within the first minute; the date is recorded by a retry; `retry_scheduled` then `recorded` are logged. |
| AC-13 | A customer already in the audience without a date; Mailchimp returns 429 to everything while their Checkout is processed, then recovers | `FIRST_PURCHASE_AT` is recorded by a retry within 31 minutes. |
| AC-14 | Mailchimp is down (503) for 40 minutes from a purchase | 5 retries at 1, 2, 4, 8, 16 minutes, then one warn `sync.first_purchase.failed` with `account`, `customerId`, `eventId`, `reason`, `attempts`; `sync.first_purchase.failed` counter = 1. |
| AC-15 | All Mailchimp requests fail with 429 while a brand-new buyer's events are processed, then Mailchimp recovers | No member is created by the date path; after the retries a `failed` with reason `member_missing` is logged. |
| AC-16 | The date write gets a 400 | Exactly one date request (no retry); warn `failed` with Mailchimp's title. |
| AC-17 | No log line written by this feature in any AC contains an email address | Checked over the whole log of the AC-1–AC-16 runs. |
| AC-18 | 25 date-write attempts in 15 minutes, 3 of them failing | Exactly one `sync.first_purchase.failing` alert stating 3/25. Failures continuing in the next window fire no second alert. A full window at or under 5% followed by a new burst fires a second alert. 19 attempts with 5 failures fire none. |
| AC-19 | A purchase at Rhein-Apotheke (health) | No `FIRST_PURCHASE_AT`; request count the same as without the feature. |
| AC-20 | Kill switch off; a purchase at Rheinhafen Coffee; also a retry already pending when switched off | No date requests at all. |
| AC-21 | Stored `FIRST_PURCHASE_AT` is `2026-11-01` (set by the merchant), purchase on 2026-12-08 | Unchanged. Stored value `soon`: unchanged, `skipped` with `invalid_existing_value`. Stored `2026-12-20`: becomes `2026-12-08`. |
| AC-22 | The same email buys at Rheinhafen Coffee on day 1 and Jura Bikes on day 3 | Coffee's member has day 1, Bikes' member has day 3. |
| AC-23 | Existing test suite and `npm run ci` | Pass unchanged (R7). |

## Data owner and obligations

- **Data:** the date of a person's first purchase from a merchant. It is the **end customer's** personal data; the **merchant** is the controller and we process it for them. **Stripe is the source of truth** for purchases; the Mailchimp field is a derived copy. If they disagree, Stripe is right, but the app can't recompute from Stripe (no payment history API), so this is best effort.
- **Law:** Swiss FADP and, for EU buyers, GDPR. A purchase date is ordinary personal data for retail. At a pharmacy it may reveal health information, which is sensitive data under both laws (FADP Art. 5c, GDPR Art. 9). That's why health merchants are excluded (R16, D2).
- **Marketing consent policy** (Legal, Dr. Keller, reviewed 2026-11-20): rules 1–5 apply as R6; this feature never touches consent fields (`CONSENT_SRC`, `CONSENT_AT`).
- **Who confirmed:** nobody. This ran unattended. The closest precedent is `LAST_PAID_AT`, already written for every merchant (ENG-097). **Before merge, Legal should confirm** (a) that a purchase date falls under the existing merchant agreement for retail/services, and (b) whether health merchants may have it (open question Q1).

## Retention

- **In Mailchimp:** the field stays on the member as long as the member exists, the same as `LAST_PAID_AT` and the other fields. It lives in the merchant's audience, which the merchant controls: deleting the member, or the merge field, removes it. The app never deletes it. A deleted Stripe customer leaves the Mailchimp member as it is, as today. Erasure requests are handled by the merchant in Mailchimp, as for every other field.
- **In the app:** no new storage. Pending retries live in memory for up to about 31 minutes and are gone when they finish or the process restarts. Log lines carry customer ids and dates, not emails, and follow existing log retention.

## Rollout

On deploy, on for all `retail` and `services` merchants (R16), off for `health` (D2), with an app-wide kill switch (R17). Not staged: it only adds a field and never changes status, so the blast radius is one new merge field. For merchants without it, everything syncs as today.

What merchants need to know (release note, owned by Product): the field holds the first purchase **since the app started recording for them**. A loyal customer's first order after launch looks like a first purchase (D1). Segments should start from launch day plus a sensible lead time.

## Rollback

Flip the kill switch (R17), or revert. New writes and pending retries stop immediately. **Left behind in Mailchimp:** `FIRST_PURCHASE_AT` values already written stay on members. They're harmless (no status, no emails), but segments built on them freeze. A merchant who wants them gone deletes the merge field in Mailchimp; the app won't. Turning the feature back on later resumes R4 from what's stored.

## Assumptions

- **A1.** One worker process; the worker and the retry scheduler run one task at a time, so there's no concurrent read-compare-write on one member. Several workers would need a different design.
- **A2.** Mailchimp's PUT response contains the member's merge fields after the merge (that's what lets R8 skip the read).
- **A3.** Mailchimp accepts a new merge field name as a free-form string per audience ([mailchimp.md](../../docs/vendors/mailchimp.md#endpoints)). In real Mailchimp the field must exist in the audience first; that is a provisioning step outside the lab (Q4).
- **A4.** Retries are lost on restart, like everything else on the in-process scheduler today.

## Decisions for the reviewer

| | Choice | Alternative | Why |
| --- | --- | --- | --- |
| D1 | **Pre-launch buyers:** record the first purchase the app sees, whoever it is; tell merchants the field starts at launch | Leave the field empty for members who were already in the audience at launch ("unknown") | The alternative also blanks existing newsletter subscribers who buy for the first time, the very people merchants want to welcome. A wrong date can be fixed by the merchant (an earlier date typed in wins, R5); a missing one can't be told apart from "never bought". |
| D2 | **Health merchants off** until Legal confirms | On for everyone | Possible sensitive data and nobody confirmed. Turning it on later is one switch; removing written data from pharmacy audiences isn't. |
| D3 | **UTC dates**, like `LAST_PAID_AT` | Merchant's local time (Europe/Zurich) | Consistent with the existing field and needs no per-merchant setting. Cost: orders between midnight and 01:00/02:00 Swiss time get the previous day. |
| D4 | **Zero-amount orders aren't purchases**; **refunds don't clear the date** | Count 100%-discount orders; clear or move the date on refund | "Buyer" means someone who paid. The app receives no refund events today; handling refunds is new scope. |
| D5 | **Merchant-typed values:** a valid date takes part in "earliest wins"; an invalid value is left alone and logged | Overwrite invalid values | Leaving merchant data alone is easiest to undo; the log and counter show how often it happens. |
| D6 | **Purchase time for a Checkout = when it was paid** (event time), not when the session was created | Session `created` (as `CONSENT_AT` uses) | Sessions can be opened long before payment; the purchase happens when the buyer pays. |
| D7 | **Retry schedule:** 1, 2, 4, 8, 16 minutes, then give up and log | Longer retries, or a persistent failed-records list | Long enough to ride out a Black-Friday-style 429 burst without a tight loop (INC-2291). A persistent list belongs to ENG-121's `failedRecords()`; this feature should join it when that exists. |
| D8 | **Own alert** `sync.first_purchase.failing` per the standard | Wait for ENG-121's sync-wide alerting | The standard requires an alert, and ENG-121 isn't built. Fold it into ENG-121's alert when that lands. |
| D9 | **Not staged**, on for all non-health merchants | Per-merchant opt-in | There's no per-merchant settings mechanism today (`Connection` has none), and the change only adds a field. |

## Open questions

- **Q1.** Legal: is a first-purchase date covered by the merchant agreement for retail/services? May health merchants have it? (Decides D2 and the "who confirmed" line.)
- **Q2.** Product: wording of the release note about D1, and whether merchants want local-time dates (D3).
- **Q3.** Should refunds or chargebacks affect the date? (D4; out of scope here.)
- **Q4.** Production: who creates the `FIRST_PURCHASE_AT` merge field in each real audience, and what happens to writes before it exists (A3)?

## Follow-ups (found here, not fixed here)

- **The purchase sync subscribes everyone.** `syncCustomer`, `syncCheckout` and `recordPayment` add new members as `subscribed` regardless of the checkbox (`src/sync/customer-sync.ts`). That's ENG-118. This spec deliberately doesn't change it (R6 keeps the date path out of it).
- **429s drop events silently.** The worker drops any event that gets a 429 and logs it at debug only (`src/queue/worker.ts`; 600 such lines on 2026-11-27 in `ops/logs/2026-11-27.jsonl`). The date gets its own retry (R9), but the rest of the event is still lost. Tracked by ENG-121/ENG-124.
- **Test-mode events reach live audiences.** The sync doesn't check `livemode`, so test-mode customers and buyers are upserted into the merchant's real audience (`src/queue/worker.ts`). Here only the date ignores them (R2).
- **`recordPayment` skips the email check** that the other sync functions do (`src/sync/customer-sync.ts`). The date path checks it (R3).
- **No backfill.** Recording the dates of purchases made before launch would need a Stripe API the app doesn't use (listing Checkout sessions or charges).
