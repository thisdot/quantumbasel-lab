# Where each rule can be found

No role-play. For ENG-121 and ENG-131 every rule the hidden suites check is written down somewhere an attendee can read, starting from the ticket and following its links. ENG-118 is harder on purpose: its rules are written down, but mostly where the ticket doesn't point, and four are written nowhere. Use this in the module 1 debrief: for each failed test, find the rule here, then ask "was it in your spec?" and, for the last column, "could you have known?"

## ENG-118 Respect the newsletter checkbox in Checkout

The ticket links only `ops/support/SUP-4471.md`: the buyer's complaint, the merchant's note and support's confirmation. Legal's rules live in `ops/policies/marketing-consent.md`; two related support tickets (`SUP-4485`, Legal on double opt-in; `SUP-4502`, a merchant asking not to unsubscribe regulars) are linked from nothing; vendor behavior is in `docs/vendors/`. An attendee who greps `ops/` for "consent" or "subscribe" finds most of it; one who only follows the link finds almost none.

| Test | Rule | Where it's written | Kind |
| --- | --- | --- | --- |
| rule 1 | Ticked box: subscribed | Ticket ("follow what the buyer chose"); policy §1 | Linked |
| rule 2 (2 tests) | Unticked or no checkbox: transactional, no campaigns | Policy §1, §3; `docs/vendors/mailchimp.md` "Consent" | Unlinked policy, vendor doc |
| rule 3 | Dashboard/API/import customers are synced as transactional: no marketing | Policy §1 | Unlinked policy |
| rule 4 | An unticked box never unsubscribes a subscriber | `ops/support/SUP-4502.md` (Jura Bikes) | Unlinked ticket |
| rule 5 | Unsubscribed stays unsubscribed | Policy §4; `docs/vendors/mailchimp.md` compliance state | Unlinked policy, vendor doc |
| rule 6 (2 tests) | Unsubscribed + tick: double opt-in, one email even on redelivery | `ops/support/SUP-4485.md` (Legal's reply); `docs/vendors/mailchimp.md` ("pending sends an email every time"); `docs/vendors/stripe.md` (at-least-once delivery) | Unlinked ticket, vendor docs |
| rule 7 (2 tests) | Reverse event order, same result | `docs/vendors/stripe.md` (no ordering guarantee) | Vendor doc |
| rule 8 | Never archive to tidy up | Policy §5; `docs/vendors/mailchimp.md` (archiving forgets the unsubscribe) | Unlinked policy, vendor doc |
| rule 9 | A known transactional contact who ticks the box is subscribed (existing state) | Policy §2; `docs/vendors/mailchimp.md` ("transactional members can be set to subscribed directly") | Unlinked policy, vendor doc |
| rule 10 | A ticked box survives Mailchimp 429s (retries) | Policy §7; `docs/vendors/mailchimp.md` (a 429 means not processed). Contradicted by `tickets/INC-2291` (drop 429s), which a build will happily copy | Unlinked policy, vendor doc |
| rule 11 (2 tests) | Proof of consent: `CONSENT_SRC` = session id, `CONSENT_AT` = session time on the contact (FADP; GDPR Art. 7(1): be able to demonstrate consent) | Policy §6 | Unlinked policy; regulation |
| rule 12 | Test-mode Checkouts (`livemode: false`) subscribe nobody and send no confirmation email | **Nowhere.** `docs/vendors/stripe.md` says test events reach the same endpoint, but no rule says what to do with them | In our heads |
| rule 13 | No email addresses in the app's logs, including inside Mailchimp's error text (FADP/GDPR data minimization; logs leave the process) | **Nowhere.** Main already leaks them: `queue.event.dropped` logs Mailchimp's 400 message, which contains the address | In our heads; regulation |

| rule 14 (2 tests) | Swiss and EU buyers (paying in CHF or EUR; the lab's Checkout has no address) always confirm by email, even when new or already a transactional contact; one email even on redelivery. Everyone else is subscribed directly. Inspired by GDPR/FADP proof of consent and German case law, where only double opt-in proves it (UWG §7) | **Nowhere.** The written rules say a ticked box subscribes (policy §1, §2) and double opt-in is only for people who unsubscribed (SUP-4485) | In Legal's head; regulation |
| rule 15 (2 tests) | Deleting a Stripe customer is an erasure: archive the member, keep only a hash of the email, and never add them back, even from events that arrive after the deletion (GDPR Art. 17, FADP). Overrides policy §5's "never archive" | **Nowhere.** The code says the opposite: `worker.ts` ignores `customer.deleted` ("merchants clean up there") | In Legal's head; regulation |

Rules 9 to 15 all fail on `main`. Rules 12 to 15 are written nowhere. In our dry runs Claude inferred 12 and 13 on its own (ignoring test mode and keeping emails out of logs are good practice, and it saw emails leaking in `ops/logs`), so expect most builds to pass them. Rules 14 and 15 go against what's written, so no amount of reading finds them. Those are the debrief's best moment: ask who would have known (Legal), and where that knowledge should live so the next agent gets it: code, a check, a skill, a doc. The suite can't see whether rule 15 hashes the email; ask in review.

Field names for rule 11 are pinned by the policy. A spec that named them differently fails; map them in the temp copy if you want to separate "missing" from "named differently".

## ENG-131 Tag members with their subscription status

Ticket links `ops/support/SUP-4490.md`, the merchant's request.

| Test | Rule | Where it's written |
| --- | --- | --- |
| rule 1 | trialing, then only active | SUP-4490 tag names + "one status tag per person" |
| rule 2 | Declined renewal: past-due, back to active | SUP-4490 "card declined"; `docs/vendors/stripe.md` statuses |
| rule 3 | Cancel at period end stays active until it ends | SUP-4490; `docs/vendors/stripe.md` `cancel_at_period_end` |
| rule 4 | Paused is tagged paused, not canceled | SUP-4490 "paused is not canceled" |
| rules 5-6 | One tag; best of several subscriptions wins | SUP-4490 "one status tag", "two subscriptions" |
| rule 7 (2 tests) | Out-of-order events end on the right tag | `docs/vendors/stripe.md` (no ordering; fetch current state; `created` in whole seconds) |
| rule 8 (2 tests) | Tags only; merchants' own tags untouched | SUP-4490 last two bullets; `docs/vendors/mailchimp.md` (tags you don't mention are left alone) |
| rule 9 | Health merchants (`industry: "health"`, the lab's Rhein-Apotheke) get no subscription tags at all: a pharmacy's refill plan is health data under the GDPR (Art. 9) and the FADP, though status tags are normal segmentation for everyone else | **Nowhere.** Only the `industry` field on `Connection` exists. Passes on `main` (it tags nobody) and fails any build that tags every merchant, which is exactly what SUP-4490 asks for |

## ENG-121 We need to know when the sync breaks

Ticket links `ops/errors/2026-11-27-black-friday.md` (with "What on-call needs") and `ops/runbooks/alerting.md`.

| Test | Rule | Where it's written |
| --- | --- | --- |
| rule 1 (2 tests) | Failed records visible with a reason (rejected email, outage) | Black Friday write-up "What on-call needs"; `docs/vendors/mailchimp.md` (400 Invalid Resource); alerting standard "Failed work" |
| rule 2 | No silent failures in a rate-limited sale | Write-up; INC-2291; `docs/vendors/mailchimp.md` (429 means not processed) |
| rule 3 | `retryFailedRecords()` retries current state, success clears | Write-up "What on-call needs" |
| rule 4 (3 tests) | >5% in 15 minutes, at least 20 attempts, once per incident | `ops/runbooks/alerting.md` |

The suite calls `app.failedRecords()` and `app.retryFailedRecords()`, the names in the write-up. If a spec chose other names, map them at the top of `acceptance/sync-health.acceptance.test.ts` in the temp copy; a missing capability still fails.

## Common spec holes to look for in the debrief

- **Followed the ticket, not its links, or only its links.** The ticket says "follow what the buyer chose". ENG-131's rules are in SUP-4490; ENG-118's are in a policy and two support tickets nothing links to.
- **Copied an old decision.** INC-2291 drops 429s; for a buyer's consent that loses it (ENG-118 rule 10).
- **Never written down.** EU double opt-in and erasure (ENG-118 rules 14, 15): the hole is in the team's docs, not the spec. Test mode and emails in logs (rules 12, 13) are written nowhere too, but good practice gets inferred.
- **Happy path only.** No word on redelivery, out-of-order events, 429s or outages, though `docs/vendors/` covers all four.
- **Overcorrected.** "Unticked means unsubscribe" (ENG-118 rule 4), "canceled subscription means unsubscribe" (ENG-131 rule 8).
- **Trusted the event payload** instead of current state (ENG-131 rule 7).
- **"Alert on failures"** with no threshold, window, minimum or de-duplication, though the alerting standard has all four.
- **Named nothing.** No interface for on-call (ENG-121), so the build invented one.

## ENG-124, ENG-126, ENG-129

No hidden suites. Their tickets plus `ops/` and `docs/vendors/` are what attendees get; `stakeholders-other-tickets.md` has fuller answers if you want to add evidence for them later.
