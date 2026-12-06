# Evidence: first purchase date

Spec: [spec.md](spec.md). Plan: [plan.md](plan.md). Built unattended on 2026-12-06; nobody was available for questions. Where the spec left a choice open, the choice is listed under [Choices made while building](#choices-made-while-building).

## How it was proved

1. The tests in `test/first-purchase.test.ts` (22 tests) and `test/failure-rate-alert.test.ts` (4 tests) were written first. They drive the whole system through `createLabEnvironment()`, using fake Stripe (checkouts, renewals, `redeliver`, `holdWebhooks`/`releaseWebhooks("reverse")`) and fake Mailchimp failures (`failNext`, `startOutage`). They assert on `env.mailchimp.peek`, `env.mailchimp.calls()`, the app's logs, counters and alerts.
2. **Before the change, all 26 failed** (`Tests 22 failed (22)` in `first-purchase.test.ts`; `failure-rate-alert.test.ts` failed to load because the module didn't exist yet). AC-9 passed on the first try because it only checked that nothing happened. I added a paid control purchase to the same run so it can fail, and it then did.
3. After the change, `npm run ci` passes: fakes unchanged, typecheck, and all 48 tests (`ci/last-run.json`: `"status":"pass"`).

How a test makes only the date write fail: `failDateWrites()` in the test file wraps `env.mailchimp.setMember` on the test side, and calls `env.mailchimp.failNext(1, status)` just before a request that sets `FIRST_PURCHASE_AT`. The fake then fails that request and records it. This is test code only. `fakes/` is untouched.

## Acceptance criteria

All results come from `npx vitest run --reporter=verbose` after the change. Files: **FP** = `test/first-purchase.test.ts`, **FRA** = `test/failure-rate-alert.test.ts`.

| Id | Requires | Test | Before | After |
| --- | --- | --- | --- | --- |
| AC-1 | One-off Checkout on 2026-12-08 sets `FIRST_PURCHASE_AT=2026-12-08` | FP `AC-1: records the date of a first one-off purchase` | fail | ✓ pass |
| AC-2 | A returning guest (new Stripe customer, same email) 2 days later keeps the date; no date request | FP `AC-2: a returning guest's later purchase keeps the first date` | fail | ✓ pass |
| AC-3 | Redelivered `checkout.session.completed`: no date request, value unchanged | FP `AC-3: a redelivered purchase event makes no date request` | fail | ✓ pass |
| AC-4 | Purchases on Dec 8 and Dec 10 delivered in reverse: Dec 8 | FP `AC-4: out-of-order purchases keep the earliest date` | fail | ✓ pass |
| AC-5 | `Anna.Meier@…` day 1 and `anna.meier@…` day 2 give one member with the day-1 date | FP `AC-5: email letter case maps to one member` | fail | ✓ pass |
| AC-6 | A 14-day trial Checkout sets no date; the first paid renewal (2026-12-22) sets it | FP `AC-6: a free trial is not a purchase; the first paid renewal is` | fail | ✓ pass |
| AC-7 | A paid subscription Checkout sets that day, with at most 1 date request across the Checkout and `invoice.paid` | FP `AC-7: a paid subscription checkout records one date` (asserts exactly 1) | fail | ✓ pass |
| AC-8 | A test-mode Checkout sets nothing; a live one the next day sets 2026-12-09 | FP `AC-8: test-mode purchases are ignored` | fail | ✓ pass |
| AC-9 | An `amount: 0` Checkout sets no date | FP `AC-9: a zero-amount checkout is not a purchase` (plus a paid control in the same run) | fail | ✓ pass |
| AC-10 | Unsubscribed buyers (opt_in and opt_out) stay `unsubscribed` and get the date. The date request has no `status`, has `status_if_new: transactional` and only `FIRST_PURCHASE_AT`. No opt-in email is sent | FP `AC-10: recording the date never changes status` | fail | ✓ pass |
| AC-11 | Compared with the same run with the feature off: +1 request for a first-time buyer, +0 for the returning one | FP `AC-11: at most one extra request for a first-time buyer, none for a returning one` | fail | ✓ pass |
| AC-12 | A 429 on the date write: nothing within 59 s; a retry at +1 min records it; `retry_scheduled` is logged before `recorded` | FP `AC-12: a rate-limited date write is retried with backoff` | fail | ✓ pass |
| AC-13 | An existing member, all requests 429 during the Checkout, then recovery: the date is recorded by a retry within 31 min | FP `AC-13: a rate-limited purchase sync still records the date later` | fail | ✓ pass |
| AC-14 | 503 for 40 min: 5 retries spaced 1, 2, 4, 8, 16 min apart; one warn `failed` with `account`, `customerId`, `eventId`, `reason`, `attempts`; counter `failed` = 1 | FP `AC-14: gives up after five retries and logs a warning` | fail | ✓ pass |
| AC-15 | All 429 for a brand-new buyer, then recovery: no member is created; `failed` with `member_missing` | FP `AC-15: the date path never creates a missing member` | fail | ✓ pass |
| AC-16 | A 400 on the date write: exactly 1 date request; warn `failed` with Mailchimp's title | FP `AC-16: a 400 on the date write is not retried` | fail | ✓ pass |
| AC-17 | No feature log line contains an email, across the AC runs | FP `AC-17: no feature log line contains an email` (checks every `sync.first_purchase.*` line from all 22 AC environments; requires all five outcomes to be present and each line to carry `account`, `customerId`, `eventId` and `date`) | fail | ✓ pass |
| AC-18 | 25 attempts with 3 failing fire one alert stating 3/25. More failures in the next window fire none. A clean full window, then a new burst, fires a second alert. 19 attempts with 5 failures fire none | FRA `AC-18: fires once per incident above 5% with at least 20 attempts`, `AC-18: re-arms after a clean window`, `AC-18: no alert under 20 attempts`, `AC-18: no alert at or under 5%`; FP `AC-18: a burst of failed date writes fires one alert` (25 real buyers, end to end) | fail | ✓ pass |
| AC-19 | A pharmacy purchase gets no date, with the same request count as the feature off | FP `AC-19: health merchants get no first purchase date` | fail | ✓ pass |
| AC-20 | Kill switch off: no date requests. Switched off with a retry pending: no further requests (no reads either) | FP `AC-20: the kill switch stops writes and pending retries` | fail | ✓ pass |
| AC-21 | Stored `2026-11-01` is kept; `soon` is kept and logged as `skipped` with `invalid_existing_value`; `2026-12-20` becomes `2026-12-08` | FP `AC-21: merchant-set values: earlier kept, invalid left alone, later replaced` | fail | ✓ pass |
| AC-22 | Same email: Coffee keeps day 1, Bikes keeps day 3 | FP `AC-22: each merchant's audience keeps its own date` | fail | ✓ pass |
| AC-23 | Existing tests and `npm run ci` pass unchanged | `test/customer-sync.test.ts`, `test/queue.test.ts`, `test/workflows.test.ts`, `fakes/fakes.test.ts`: no expectation changed, all pass; `npm run ci` gives `checks: pass` | pass | ✓ pass |

## Scenario: `npm run scenario -- first-purchase`

Two weeks of buyers. The scenario uses only `env.stripe`, `env.advance` and `env.mailchimp.peek`, so it also runs on the code before the change, where every value prints as `-`.

```
anna.meier@example.ch      coffee: first order Dec 8                    FIRST_PURCHASE_AT=2026-12-08 status=subscribed
luca.rossi@example.ch      coffee: guest Dec 8, guest again Dec 10      FIRST_PURCHASE_AT=2026-12-08 status=subscribed
sophie.keller@example.ch   coffee: Dec 8 + Dec 10, delivered reversed   FIRST_PURCHASE_AT=2026-12-08 status=subscribed
noah.weber@example.ch      coffee: test mode Dec 8, real order Dec 10   FIRST_PURCHASE_AT=2026-12-10 status=subscribed
leon.huber@example.ch      coffee: free trial Dec 8, first paid Dec 22  FIRST_PURCHASE_AT=2026-12-22 status=subscribed
mia.schmid@example.ch      pharmacy: order Dec 8                        FIRST_PURCHASE_AT=-          status=subscribed
```

Luca left the box unticked but shows `subscribed`. The existing purchase sync caused that (ENG-118, a follow-up in the spec), not the date path: every date request below has `status_if_new: "transactional"` and no `status`.

### Mailchimp requests that matter (`var/first-purchase/mailchimp.calls.jsonl`)

Every request that sets `FIRST_PURCHASE_AT` in the run. There are 7 in total:

```
{"at":"2026-12-08T08:01:00.000Z","method":"PUT","path":"/lists/list_coffee/members/198f434293f0d63cbf5b711734b063b4","body":{"email_address":"anna.meier@example.ch","status_if_new":"transactional","merge_fields":{"FIRST_PURCHASE_AT":"2026-12-08"}},"status":200}
{"at":"2026-12-08T08:01:00.000Z","method":"PUT","path":"/lists/list_coffee/members/75cf1c7fb6c7b7b63eadd279fb51b6ac","body":{"email_address":"luca.rossi@example.ch","status_if_new":"transactional","merge_fields":{"FIRST_PURCHASE_AT":"2026-12-08"}},"status":200}
{"at":"2026-12-10T08:11:00.000Z","method":"PUT","path":"/lists/list_coffee/members/a867aefdab72538a809fe3de7fa2775d","body":{"email_address":"sophie.keller@example.ch","status_if_new":"transactional","merge_fields":{"FIRST_PURCHASE_AT":"2026-12-10"}},"status":200}
{"at":"2026-12-10T08:11:00.000Z","method":"PUT","path":"/lists/list_coffee/members/a867aefdab72538a809fe3de7fa2775d","body":{"email_address":"sophie.keller@example.ch","status_if_new":"transactional","merge_fields":{"FIRST_PURCHASE_AT":"2026-12-08"}},"status":200}
{"at":"2026-12-10T08:11:00.000Z","method":"PUT","path":"/lists/list_coffee/members/98532da445c42c9791721bf34fceb015","body":{"email_address":"noah.weber@example.ch","status_if_new":"transactional","merge_fields":{"FIRST_PURCHASE_AT":"2026-12-10"}},"status":200}
{"at":"2026-12-22T08:21:00.000Z","method":"PUT","path":"/lists/list_coffee/members/b0f8d2e7c87206efdb0d2fe5b829aa05","body":{"email_address":"leon.huber@example.ch","status_if_new":"subscribed","merge_fields":{"LAST_PAID_AT":"2026-12-22"}},"status":200}
{"at":"2026-12-22T08:21:00.000Z","method":"PUT","path":"/lists/list_coffee/members/b0f8d2e7c87206efdb0d2fe5b829aa05","body":{"email_address":"leon.huber@example.ch","status_if_new":"transactional","merge_fields":{"FIRST_PURCHASE_AT":"2026-12-22"}},"status":200}
```

(The `LAST_PAID_AT` line is the existing renewal upsert, unchanged. It is shown because its response is what the date write compares against.)

What these show:

- **Luca's return on Dec 10 has no date request.** The app logged `sync.first_purchase.unchanged … "date":"2026-12-10","stored":"2026-12-08"` instead (R8).
- **Sophie's reversed delivery:** the Dec 10 purchase arrived first and was written. The Dec 8 purchase arrived next and moved the date earlier. That is one date request per purchase, within R8, and the final value is the earliest date (R4).
- **Noah's test-mode order and Leon's trial Checkout** (`amount_total: 0`, `0` invoice) have no date request. **Mia (pharmacy)** has none either.
- The feature's log lines in `var/first-purchase/app.log.jsonl` carry ids only, for example `{"level":"info","msg":"sync.first_purchase.recorded","account":"acct_rheinhafen_coffee","customerId":"cus_000001","eventId":"evt_000005","date":"2026-12-08"}`.

## Choices made while building

The spec didn't settle these. Each time I took the option that is easiest to undo.

1. **Alert evaluation runs every minute, not on every attempt.** If the check ran on every attempt, "3/25" could never be reported: the alert would fire at 2/24 first. So `FailureRateAlert.record()` stores attempts, and `evaluate()` runs from the job scheduler every minute (`first-purchase-alert` job). The incident ends after the rate has stayed at or under 5% for 15 minutes of evaluations.
2. **What counts as an attempt (R14/R15).** These count: each date write, and each retry run, including one whose re-read shows nothing needs writing. A failed upsert of the existing sync is not counted as an attempt; it only starts the retry schedule.
3. **`attempts` in the `failed` log line** is the number of date attempts for that purchase. That is 5 in AC-14 (only retries, because the upsert failed), and the failed write plus its retries when the date write itself failed.
4. **Retry spacing:** the delays 1, 2, 4, 8 and 16 minutes run from the previous attempt, so the retries happen at +1, +3, +7, +15 and +31 minutes. That fits "about 31 minutes" and AC-14's 40-minute outage.
5. **`member_missing` keeps retrying** until the fifth retry (R10 says it "counts as a failed attempt"). Then `failed` is logged with reason `member_missing`.
6. **Mailchimp's `detail` in the `failed` log** has anything that looks like an email replaced with `<email>`. The fake's 400 detail can quote the address ("… looks fake or invalid"), and R13 forbids emails in logs. `title`, `status` and `reason` (`"<status> <title>"`) are logged as they are.
7. **Purchases with no usable email** are logged as `sync.first_purchase.skipped` with reason `no_email`, and only for merchants that have the feature (R16).
8. **Kill switch** is `app.features.firstPurchaseDate`, read on every use. It can be set at start through `createApp({ features: { firstPurchaseDate: false } })` or `createLabEnvironment({ features })`, or flipped at runtime. A retry that comes due while it is off ends silently, with no read, no write and no log line.

## Not proved here (outside the lab)

- **Q1 (Legal):** whether a first-purchase date is covered for retail and services, and whether health merchants may have it. Health is off, as D2 says. The PR should wait for the reviewer to record Legal's answer.
- **Q4 (provisioning):** in real Mailchimp, the `FIRST_PURCHASE_AT` merge field must exist in each audience before writes succeed (A3). Until it does, real writes would come back as 400s. They would be logged as `failed`, not retried, and would count toward the alert.
- **A1 (single worker):** the read-compare-write is safe only with one worker process and an in-process scheduler, as in the lab.
