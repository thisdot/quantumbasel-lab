#!/usr/bin/env bash
# Writes the ticket, the files it links, docs/vendors and gates/spec-criteria.md into the empty workspace.
set -euo pipefail
mkdir -p tickets
cat > tickets/ENG-121-sync-health.md <<'END_OF_FILE'
---
id: ENG-121
title: We need to know when the sync breaks
status: ready
type: feature
reporter: Customer Success (Marco)
created: 2026-12-01
links: [ops/errors/2026-11-27-black-friday.md, ops/metrics/daily.csv, ops/runbooks/alerting.md]
---

After one merchant's Black Friday sale, they asked us a few days later why hundreds of buyers never got the welcome series. We had no idea anything was wrong until they told us.

We need to know when the sync breaks.
END_OF_FILE
mkdir -p ops/errors
cat > ops/errors/2026-11-27-black-friday.md <<'END_OF_FILE'
# Black Friday: buyers missing from Mailchimp

Written up by on-call (Reto), 2026-12-01.

Jura Bikes' Black Friday sale on Fri 27 Nov had ~1,200 orders in about 20 minutes. On Tue 1 Dec they asked why many buyers never got the welcome series.

- Stripe has every order. Mailchimp is missing about a quarter of the buyers.
- `ops/logs/2026-11-27.jsonl` has no warnings or errors for most of the missing buyers. They just aren't there.
- Three orders don't appear in Mailchimp at all, and the only trace is a warning that says an event was dropped.
- A Rheinhafen Coffee order placed during the sale took 40 minutes to reach Mailchimp.
- No alert fired. We don't have alerts on the sync.

We had to re-enter the missing buyers by hand from a Stripe export. Opened ENG-121 and ENG-124.

## What on-call needs (Reto)

- Every customer that failed to sync, with the reason, the account and when it last failed. The admin page will call `app.failedRecords()` to list them and `app.retryFailedRecords()` to retry them all; build those two.
- Retrying must sync what the customer looks like in Stripe **now**, not replay a three-hour-old event. A record that syncs on retry drops off the list.
- Emails Mailchimp rejects can't be fixed by retrying, but they still have to show up, with Mailchimp's reason.
- Alerts per the [alerting standard](../runbooks/alerting.md).
- We can't go back to requeueing 429s in a tight loop (INC-2291). Back off.
END_OF_FILE
mkdir -p ops/metrics
cat > ops/metrics/daily.csv <<'END_OF_FILE'
date,webhook.queued,queue.event.processed,queue.event.ignored,sync.customer.upserted,sync.checkout.upserted,sync.payment.recorded
2026-11-24,20,20,12,4,4,0
2026-11-27,6005,5401,3603,899,899,0
END_OF_FILE
mkdir -p ops/runbooks
cat > ops/runbooks/alerting.md <<'END_OF_FILE'
# Alerting standard

Applies to every service we run. Written by the platform team, 2026-06.

## When to alert

- Alert on **failure rate**, not single failures: more than **5%** of attempts failing over a rolling **15-minute** window.
- Don't alert on tiny samples: only when the window has **at least 20 attempts**.
- **One alert per incident.** Don't re-page every window while the incident lasts. The incident is over once the rate has stayed at or under the threshold for a full window; only then can a new alert fire.

## What an alert must say

- What's failing and how much (failures / attempts in the window).
- Where to look next (the failed records, the dashboard, the logs).

## Failed work

Anything that failed must be visible somewhere an on-call engineer can see it, with a reason, and must be retryable once the cause is fixed. "It's in the debug logs" doesn't count.
END_OF_FILE
mkdir -p docs/vendors
cat > docs/vendors/mailchimp.md <<'END_OF_FILE'
# Mailchimp: what this app uses

A simplified excerpt of Mailchimp's Marketing API. In the lab, Mailchimp is a stand-in in `fakes/` (don't read it; what you can call is in `src/lab-interfaces.ts`). It behaves like the real API where it matters here and records every request.

## Audiences and members

Each merchant has one audience (list). A member is addressed by its **subscriber hash**: the MD5 of the lowercased email.

| Status | Meaning | Gets campaigns |
| --- | --- | --- |
| `subscribed` | Opted in | yes |
| `pending` | Double opt-in email sent, waiting for the person to confirm | no |
| `unsubscribed` | Opted out. The member stays in the audience with its unsubscribe date and reason. | no |
| `transactional` | Known contact who never opted in to marketing | no |
| `archived` | Removed with `DELETE`. Out of the audience, and its history is gone. | no |

## Endpoints

| Client method | HTTP | Notes |
| --- | --- | --- |
| `getMember(listId, email)` | `GET /lists/{list_id}/members/{hash}` | `undefined` if not found or archived |
| `setMember(listId, input)` | `PUT /lists/{list_id}/members/{hash}` | Add or update. `status_if_new` applies only when the member is new (or was archived). `status` changes an existing member. |
| `archiveMember(listId, email)` | `DELETE /lists/{list_id}/members/{hash}` | Archives. Archived members can be re-added with `PUT`, and they come back as brand-new members with `status_if_new`. **Any earlier unsubscribe is forgotten.** |
| `updateMemberTags(listId, email, tags)` | `POST /lists/{list_id}/members/{hash}/tags` | `[{ name, status: "active" \| "inactive" }]`. Tags you don't mention are left alone. 404 if the member doesn't exist. |

Merge fields (`FNAME`, `LNAME`, `STRIPE_ID`, `LAST_PAID_AT`, ...) are free-form strings per audience. `PUT` merges the fields you send into the member's existing ones.

### Consent

Mailchimp's terms of use only allow `subscribed` (or `pending`) for people who opted in to marketing. Contacts you know from purchases but who never opted in belong in the audience as `transactional`: they can receive order and shipping emails, never campaigns. Adding non-consenting contacts as subscribers can get the merchant's account suspended.

### Status changes

- `transactional` members can be set to `subscribed` directly.
- Recipients can unsubscribe themselves with the link in every campaign. The app isn't told; the member's status just becomes `unsubscribed`.
- Setting `status: "subscribed"` on a member who is `unsubscribed` fails with **400 Member In Compliance State**.
- Setting `status: "pending"` sends the member a confirmation email, every time. Mailchimp changes them to `subscribed` when they click the link.

## Rate limits and errors

- At most **10 simultaneous connections** per API key. Over the limit you get **429 Too Many Requests**. Don't count on a `Retry-After` header (the fake never sends one); back off and retry. A 429 means the request was not processed.
- 5xx errors are transient; retry them.
- 400s are not transient; retrying the same request gets the same answer. Adding a member whose email is malformed or looks made up (`test@test.com`, throwaway domains) fails with **400 Invalid Resource**: "... looks fake or invalid, please enter a real email address."
- In the lab, scenarios set the fake's limit per minute (60 in `npm run scenario`). Tests can force failures with `failNext(n, status)`.
END_OF_FILE
mkdir -p docs/vendors
cat > docs/vendors/stripe.md <<'END_OF_FILE'
# Stripe: what this app uses

A simplified excerpt of the parts of Stripe this app touches. In the lab, Stripe is a stand-in in `fakes/` (don't read it; what you can call is in `src/lab-interfaces.ts`). Where the lab simplifies the real API, it says so here.

## Connected accounts

Merchants install the app on their Stripe account. Every event carries the merchant's `account` id. `src/connections.ts` maps each account to that merchant's Mailchimp audience.

## Objects

### Customer (`cus_…`)

| Field | Notes |
| --- | --- |
| `email` | Can be `null`. Stripe doesn't check that it's deliverable. |
| `name` | Free text, can be `null`. |
| `metadata` | Merchant-defined key/value strings. |

Checkout creates a **new customer for every guest purchase**, even when the same email bought before. One email can belong to several customers.

### Checkout Session (`cs_…`)

Stripe's hosted payment page. `checkout.session.completed` is sent when the buyer has paid (or started a subscription).

| Field | Notes |
| --- | --- |
| `mode` | `payment` (one-off purchase) or `subscription`. |
| `customer` | The customer Checkout used or created. |
| `customer_details.email`, `.name` | What the buyer typed in. |
| `consent` | `null` unless the merchant turned on consent collection. Then `{ promotions: "opt_in" \| "opt_out" }`: the buyer ticked, or didn't tick, the checkbox for promotional emails. Stripe stores this only on the session; the customer object doesn't carry it. |
| `amount_total`, `currency` | Smallest currency unit (rappen, cents). `0` for a subscription that starts with a free trial. |
| `subscription` | The subscription id when `mode` is `subscription`. |

### Subscription (`sub_…`)

| Field | Notes |
| --- | --- |
| `customer` | A customer can have more than one subscription. |
| `status` | `trialing`, `active`, `past_due` (a renewal payment failed; Stripe keeps retrying), `unpaid`, `paused` (collection paused, e.g. a trial ended without a payment method or the merchant paused it), `canceled`, `incomplete`. |
| `cancel_at_period_end` | `true` when the customer canceled but keeps the subscription until `current_period_end`. Status stays `active` until then. |
| `plan.nickname` | The plan's display name. (Real Stripe: `items.data[].price`.) |
| `trial_end`, `current_period_end`, `canceled_at` | Unix seconds. |

### Invoice (`in_…`)

Subscriptions bill through invoices, including the first one (a `0` invoice when there's a trial). One-off Checkout payments don't create invoices.

| Field | Notes |
| --- | --- |
| `customer`, `customer_email`, `subscription` | |
| `status` | `open` until paid, then `paid`. |
| `amount_due`, `amount_paid`, `currency` | Smallest currency unit. |
| `status_transitions.paid_at` | Unix seconds, once paid. |
| `attempt_count` | Payment attempts so far. |

## Webhook events

Stripe sends a `POST /webhooks/stripe` for every event the endpoint subscribes to. The app's endpoint subscribes to **all** events.

```json
{
  "id": "evt_000123",
  "object": "event",
  "type": "checkout.session.completed",
  "created": 1796372040,
  "account": "acct_rheinhafen_coffee",
  "livemode": true,
  "data": {
    "object": { "id": "cs_000042", "customer": "cus_000042", "customer_details": { "email": "anna.meier@example.ch", "name": "Anna Meier" }, "consent": { "promotions": "opt_in" } }
  }
}
```

| Type | Sent when |
| --- | --- |
| `customer.created` / `.updated` / `.deleted` | A customer is created (Checkout, Dashboard, API, import), changed or deleted. `.updated` carries `previous_attributes` with the old values of what changed. |
| `checkout.session.completed` | A buyer finished Checkout. |
| `customer.subscription.created` | A subscription starts (with or without a trial). |
| `customer.subscription.updated` | Anything on the subscription changes: status, `cancel_at_period_end`, the period. `previous_attributes` shows what changed. |
| `customer.subscription.paused` / `.resumed` | Collection paused or resumed (also sends `.updated`). |
| `customer.subscription.deleted` | The subscription has ended (`status: canceled`). |
| `invoice.created`, `invoice.finalized` | An invoice is drafted and ready to collect. |
| `invoice.paid` / `invoice.payment_succeeded` | An invoice was paid. |
| `invoice.payment_failed` | A payment attempt failed. |
| everything else | `payment_intent.*`, `charge.*` and so on. A single purchase sends several of these. |

One Checkout purchase sends 5 events (one-off) to 9 (subscription). Their order in the lab: `customer.created`, subscription and invoice events, payment events, `checkout.session.completed`.

### Delivery guarantees

- **At least once.** Stripe retries for up to three days when the endpoint doesn't return 2xx. Retries reuse the event `id`. Stripe can also send the same event more than once without any failure on your side.
- **No ordering guarantee.** Events can arrive in a different order than they were created. `created` is in whole seconds, so events from one action often share it. Stripe's advice: when order matters, fetch the object's current state from the API instead of trusting the event payload.
- Respond with 2xx quickly (within seconds) and do the work asynchronously.
- **Test mode.** Merchants try things in test mode; those events have `livemode: false`. (The lab sends test and live events to the same endpoint.)

### Signatures

Every webhook has a `Stripe-Signature` header: `t=<unix seconds>,v1=<hex>`, where `v1` is HMAC-SHA256 of `"<t>.<raw body>"` with the endpoint's signing secret (`whsec_…`). Reject a request whose signature doesn't match or whose `t` is more than 5 minutes off. In the lab the secret is `stripe.webhookSecret`.

## API calls the app can make

| Client method | HTTP |
| --- | --- |
| `retrieveCustomer(account, id)` | `GET /v1/customers/{id}` |
| `retrieveSubscription(account, id)` | `GET /v1/subscriptions/{id}` |
| `listSubscriptions(account, customerId)` | `GET /v1/subscriptions?customer={id}&status=all` |

Each is one request. All return the object's current state, not the state at the time of an event.

## Workflows custom actions

Stripe Workflows lets merchants automate steps ("when a subscription starts, do X"). Apps can offer **custom actions** as steps. When a step runs, Stripe calls the app with the run id, the account, the customer and the merchant's input, and shows the result in the workflow's run history.

Simplified contract used in this lab (`src/workflows/types.ts`):

- Request: `{ run_id, account, customer_id, input }`
- Response: `{ status: "succeeded", output? }` or `{ status: "failed", error: { message } }`. The merchant sees `message` in the Dashboard.
- If the call fails or times out, Stripe retries the step **with the same `run_id`**.

The app currently offers one action, **Add Mailchimp tags** (`src/workflows/add-tags-action.ts`).
END_OF_FILE
mkdir -p gates
cat > gates/spec-criteria.md <<'END_OF_FILE'
# Spec criteria

A spec is ready for an unattended build when someone who wasn't in the room could build it and prove it is done, without asking the author anything.

Judge each criterion as **pass**, **fail** or **unsure**, and quote the part of the spec that decides it. Missing is a fail. Unsure blocks approval just like fail.

1. **Done is checkable.** Every requirement has an acceptance criterion that a test or a person could check with a yes or no. "Fast", "reliable" and "handled properly" are not checkable.
2. **Edge cases are pinned.** The spec states what happens with repeated input, out-of-order input, partial failure and invalid input wherever they can occur. Stripe webhooks can repeat and arrive out of order.
3. **Vendor failures have a behavior.** For every call to Stripe or Mailchimp, the spec says what happens when it is rate-limited (429) or fails, and nothing depends on a failure being noticed by luck.
4. **Obligations are explicit.** If the change touches personal data or who receives marketing email, the spec states the legal and contractual rules that apply, and who confirmed them.
5. **We would know if it broke.** The spec says how a failure shows up in production: what is logged or recorded, and what alerts.
6. **It describes behavior, not code.** The spec says what the system must do. File-by-file changes and function names belong in the plan.
7. **Unknowns are named.** Open questions and assumptions are listed, not hidden in confident wording.
END_OF_FILE
