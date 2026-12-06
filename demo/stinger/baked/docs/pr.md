# first-purchase-date: record `FIRST_PURCHASE_AT`, the earliest purchase per email

> Merchants want to find first-time buyers in Mailchimp: record the date of each person's first purchase.

Intent: [intent.md](intent.md) · Spec: [spec.md](spec.md) · Plan: [plan.md](plan.md) · Evidence: [evidence.md](evidence.md). Reviewed diff: `3528684..HEAD` (commits `2ad983a`, `cdc2a61`).

## What changed

Each buyer in a coffee or bike shop's Mailchimp audience now gets a `FIRST_PURCHASE_AT` date (UTC, `YYYY-MM-DD`), so merchants can build segments like "first purchase in the last 7 days". The date only ever moves earlier. Returning guests (each with a new Stripe customer), repeated or out-of-order webhooks, and different letter case in the email all leave the first date in place. Free trials, zero-amount orders and test-mode orders don't count. Pharmacy (health) merchants don't get the field until Legal says they can. Writing the date never changes anyone's subscription status. If Mailchimp is busy or down, the app retries the date write for about 31 minutes, then logs a warning, and on-call gets an alert when too many of these writes fail.

Code: [src/sync/first-purchase.ts](../../src/sync/first-purchase.ts) (new), [src/observability/failure-rate-alert.ts](../../src/observability/failure-rate-alert.ts) (new). [src/queue/worker.ts](../../src/queue/worker.ts), [src/sync/customer-sync.ts](../../src/sync/customer-sync.ts) (now returns the upserted member; requests unchanged), [src/app.ts](../../src/app.ts), [src/lab-environment.ts](../../src/lab-environment.ts) and [src/scenarios/index.ts](../../src/scenarios/index.ts) are changed. The first-purchase part is documented in [docs/architecture.md](../../docs/architecture.md).

## Criteria and evidence

I ran the checks again myself: `npx vitest run` passed **48/48** (22 in [test/first-purchase.test.ts](../../test/first-purchase.test.ts), 4 in [test/failure-rate-alert.test.ts](../../test/failure-rate-alert.test.ts)). `npm run scenario -- first-purchase` printed the same six lines as [evidence.md](evidence.md). The diff leaves `fakes/`, `trainer/` and existing test files untouched. I read each test against its criterion. I did not re-run `npm run ci` or typecheck. `ci/last-run.json` says `pass`, recorded at `2ad983a` (the pre-commit tree).

| AC | Evidence | Verdict |
| --- | --- | --- |
| AC-1 first one-off purchase → `2026-12-08` | `AC-1: records the date…` peeks the member. Scenario: `anna.meier … FIRST_PURCHASE_AT=2026-12-08` | **proven** |
| AC-2 returning guest keeps date, no date request | `AC-2` asserts a new customer id, the date is unchanged and date requests stay at 1. Scenario: Luca has 1 date PUT and logs `unchanged` | **proven** |
| AC-3 redelivery → no date request | `AC-3` redelivers the same event id; date requests stay at 1 | **proven** |
| AC-4 reversed delivery keeps the earliest | `AC-4` (hold, then `releaseWebhooks("reverse")`). Scenario: Sophie's PUTs go `12-10` then `12-08` | **proven** |
| AC-5 letter case → one member | `AC-5` peeks both cases; 1 date request | **proven** |
| AC-6 trial isn't a purchase; the first paid renewal is | `AC-6` checks the field is undefined after the trial Checkout and `2026-12-22` after the renewal. Scenario: Leon | **proven** |
| AC-7 paid subscription Checkout: that day, ≤1 date request | `AC-7` asserts exactly 1. It doesn't assert that `invoice.paid` was processed. The scenario log shows the fake does emit it at Checkout (`in_000001`) | **proven** |
| AC-8 test mode ignored | `AC-8`: 0 date requests, then `2026-12-09` live | **proven** |
| AC-9 `amount: 0` → no date | `AC-9`, with a paid control in the same run so the test can fail | **proven** |
| AC-10 unsubscribed stays unsubscribed; no `status`; no opt-in email | `AC-10` (opt_in and opt_out buyers): status, a body with no `status`, `status_if_new: transactional`, only `FIRST_PURCHASE_AT`, and no new `opt_in_confirmation` | **proven** |
| AC-11 +1 request for a first-time buyer, +0 for a returning one | `AC-11` diffs `calls().length` against a flag-off env after each purchase (+1, then still +1 cumulative) | **proven** |
| AC-12 429 on the date write → nothing in the first minute, then a retry records it | `AC-12`: 1 request at +59 s, 2 at +60 s, the second is 200; `retry_scheduled` is logged before `recorded` | **proven** (see the test-helper note below) |
| AC-13 429 on the purchase sync → date recorded by a retry within 31 min | `AC-13`. The outage lasts only about 1 minute, so only the first retry is exercised | **proven** |
| AC-14 503 for 40 min → 5 retries, one warn `failed`, counter 1 | `AC-14`: 5 GETs with **gaps** of 1, 2, 4, 8 and 16 min (that is +1, +3, +7, +15, +31), one warn line with all the fields, `metrics.get(...) === 1` | **weak**: proven only under the cumulative reading of R9 ("attempts at 1, 2, 4, 8 and 16 minutes after the failure"). See decision D7 |
| AC-15 date path never creates a member; `member_missing` | `AC-15`: member absent after 60 min, no 200 date PUT, one warn `failed` with `member_missing` | **proven** |
| AC-16 400 → one date request, warn with Mailchimp's title | `AC-16`: 1 request with status 400; warn. It only asserts that `title` is non-empty. The code copies `error.title` straight from Mailchimp | **proven** (loose assertion) |
| AC-17 no email in any feature log line | `AC-17` scans every `sync.first_purchase.*` line from all 22 test environments (more than the AC-1–16 the criterion asks for). It requires all five outcomes to appear and fails on any `@`. Scenario log: 0 lines with `@`. The 400 `detail` is redacted to `<email>` | **proven** (depends on test order inside the file: it fails if run alone with `-t`) |
| AC-18 3/25 fires one alert; no re-fire in the same incident; re-arms after a clean window; 19 attempts with 5 failures → none | 4 unit tests in `failure-rate-alert.test.ts`, plus end-to-end `AC-18: a burst…` (25 Bikes buyers, exactly one alert, then every date is recorded) | **proven**. The "3/25" text is proven only for a burst evaluated once. In the app, evaluation runs every minute, so a real alert reports the counts at the first minute the threshold is crossed |
| AC-19 health → no date, same request count | `AC-19` against a flag-off baseline: no feature log lines, and a retail control in the same app | **proven** |
| AC-20 kill switch: no date requests; pending retry writes nothing | `AC-20`: flag off from the start, and flipped at runtime with a retry pending (no reads either over 31 min) | **proven** |
| AC-21 merchant-set values: earlier kept, `soon` skipped, later replaced | `AC-21`: 3 seeded members, 1 app date request, 1 `skipped` with `invalid_existing_value` | **proven** |
| AC-22 per-merchant audiences | `AC-22`: Coffee `12-08`, Bikes `12-10` | **proven** |
| AC-23 existing tests and CI pass unchanged | My run: 48/48. No existing test file changed. CI is per `ci/last-run.json` (not re-run by me) | **proven** |

**Test-helper note.** `failDateWrites()` (used by AC-12, 16, 18 end-to-end and 20) replaces `env.mailchimp.setMember` on the fake's instance so it can call `failNext()` just before a date write. It doesn't touch `fakes/`, and `failNext` is a lab interface. Still, it is a monkeypatch rather than something [src/lab-interfaces.ts](../../src/lab-interfaces.ts) offers. I read it: it only arms `failNext` and then calls the original, so it doesn't fake the outcomes the tests assert.

## Decisions for the reviewer

| | Choice in the spec | My recommendation |
| --- | --- | --- |
| D1 | Pre-launch buyers: record the first purchase the app sees; the release note says the field starts at launch | **Accept**, on the condition that Product writes the release note (Q2) before merchants get the field. Without it, every loyal customer's next order shows up as "first purchase". |
| D2 | Health merchants off until Legal confirms | **Accept.** The code matches (`enabledFor` allows only `retail`/`services`; AC-19). |
| D3 | UTC dates, like `LAST_PAID_AT` | **Accept for now.** Ask Product (Q2) whether Swiss local dates matter. Orders between 00:00 and 01:00/02:00 Zurich time get the previous day. |
| D4 | Zero-amount orders don't count; refunds don't clear the date | **Accept.** The app gets no refund events today. |
| D5 | A valid merchant-typed date takes part in "earliest wins"; an invalid value is left alone and logged | **Accept** (AC-21). |
| D6 | A Checkout is dated by when it was paid (`event.created`) | **Accept.** |
| D7 | Retries 1, 2, 4, 8, 16 min, then give up and log | **Accept the schedule, and make one wording call.** The code spaces retries by those gaps (+1, +3, +7, +15, +31 min), which matches the spec's "about 31 minutes" but not a literal reading of "at 1, 2, 4, 8 and 16 minutes after the failure". The cumulative reading is the better one for a 429 burst; amend R9's wording to match. Also note: after giving up, the date isn't retryable, which falls short of the alerting standard's "must be retryable once the cause is fixed". This decision defers that to ENG-121's `failedRecords()`. |
| D8 | Own alert `sync.first_purchase.failing` | **Accept.** `FailureRateAlert` is generic enough for ENG-121 to reuse. |
| D9 | Not staged; on for all non-health merchants | **Accept only after Q4 is settled** (see the risk below). |

Choices made while building ([evidence.md § Choices](evidence.md#choices-made-while-building)) also need a nod. These include: alert evaluation every minute; a retry whose re-read finds nothing to write counts as a successful attempt; a failed purchase upsert starts the retry schedule but doesn't count as an attempt; `member_missing` keeps retrying until the fifth retry; Mailchimp's `detail` is email-redacted. I agree with all of them.

## Risk and rollout

- **Data touched.** One new merge field, `FIRST_PURCHASE_AT`, on members of retail/services audiences. That is buyers' personal data, with the merchant as controller. Every date write is `PUT` with only that field, `status_if_new: "transactional"`, and no `status`. I checked this in the code (`write()`), in AC-10, and in all 6 date PUTs in `var/first-purchase/mailchimp.calls.jsonl`. Retries read with `getMember`, which returns nothing for archived members, so a retry never re-adds an archived or unsubscribed person (AC-15). Logs carry ids and dates only. Nothing new is stored in the app; pending retries live in memory and are lost on restart (A4).
- **Rollout as specified:** on at deploy for retail/services, off for health, with an app-wide kill switch. **The code matches.** `features.firstPurchaseDate` defaults to `true`, and `enabledFor` checks the industry. The kill switch is the in-memory `app.features` object, settable through `createApp({ features })` or at runtime. There is no env/config wiring, so in production "flip the switch" means a redeploy or code that holds the `App`. Decide whether that's enough for R17.
- **Rollback as specified:** kill switch or revert. Values already written stay in Mailchimp, and merchants can delete the merge field. The code matches: when the switch is off, a pending retry ends without a read or write (AC-20).
- **Launch risk: Q4 merge-field provisioning.** Real Mailchimp rejects an unknown merge field (A3), so writes made before the field exists get a 400. They are logged as `failed`, not retried, and count toward the alert. Because the feature is on by default, deploying before provisioning would page on-call for every first-time buyer. Those buyers' *next* order would then record a later date as their first. Provision the field in every retail/services audience before deploying, or deploy with the flag off.
- **Known data loss under load (accepted by the spec).** During a 429 storm, a brand-new buyer's purchase upsert is dropped (INC-2291). The date retry then finds no member and gives up with `member_missing`, and their next order records a later date as their first. This is visible (warn log, counter, alert), not silent. The real fix is ENG-121/124.
- **Concurrency:** read-compare-write is safe only with a single worker (A1), which is true today.

## Follow-ups (not fixed here)

- **ENG-118:** the existing purchase sync still adds new members as `subscribed` whatever the checkbox says. Scenario: `luca.rossi` opted out and shows `status=subscribed`. Not caused by this change.
- **ENG-121/124 / INC-2291:** 429s still drop the rest of the event at debug level. A durable failed-records list would make given-up dates retryable (D7).
- **Test-mode events reach live audiences:** the existing sync doesn't check `livemode` (noah.weber's test order was upserted).
- **`LAST_PAID_AT` is set by €0 trial invoices:** in the scenario, Leon's trial wrote `LAST_PAID_AT=2026-12-08` with nothing paid. This behavior predates the change; I found it while checking AC-6.
- **`recordPayment` doesn't check for `@` in the email** (the date path does).
- **No backfill** of purchases from before launch (needs a Stripe API the app doesn't use).
- **Kill switch has no config/env wiring** (see Rollout).
- **Minor:** [evidence.md](evidence.md) says the scenario has "7 in total" requests setting `FIRST_PURCHASE_AT`. There are 6; the 7th line it lists is the `LAST_PAID_AT` upsert shown for context.

## Verdict

Not ready to merge yet: the code and tests hold up against the spec, but the spec itself makes merge wait on Legal's answer (Q1), and the merge-field provisioning plan (Q4) has to be settled before this ships on by default.
