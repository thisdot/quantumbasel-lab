# Intent: record each person's first purchase date

> Merchants want to find first-time buyers in Mailchimp: record the date of each person's first purchase.

Work id: `first-purchase-date`. No ticket exists yet; this intent came in as a one-line request. Written unattended: nobody was available for questions, so every answer below names the part of the repo it came from.

## Problem

Merchants want to send first-time buyers something different from regulars: a welcome series, a "how was your first order?" email, a second-order discount. Today they can't build that segment in Mailchimp. What the app writes to a member is `FNAME`, `LNAME`, `STRIPE_ID` and, for subscription invoices only, `LAST_PAID_AT` ([ENG-097](../../tickets/ENG-097-sync-customers.md), [architecture](../../docs/architecture.md)). Nothing says when someone first bought.

Merchants can't easily work it out themselves either:

- **One person, several Stripe customers.** Checkout creates a new Stripe customer for every guest purchase, even when the same email has bought before ([Stripe docs](../../docs/vendors/stripe.md#customer-cus_)). "First purchase per Stripe customer" would mark returning guests as first-time buyers on every order. The person is the email, which is also how Mailchimp identifies a member ([Mailchimp docs](../../docs/vendors/mailchimp.md#audiences-and-members)).
- **One-off purchases leave no paid date.** `LAST_PAID_AT` comes from paid invoices, and one-off Checkout payments don't create invoices ([Stripe docs](../../docs/vendors/stripe.md#invoice-in_)). Most coffee and bike orders are one-off.
- **Events repeat and arrive out of order.** Stripe delivers at least once and doesn't guarantee order ([Stripe docs](../../docs/vendors/stripe.md#delivery-guarantees)). If you write "the date of the purchase we just processed", a late-arriving older event or a newer one processed first records the wrong date.

## Proposed outcome

Each member of a merchant's audience who has bought from that merchant carries the date of their first purchase there. Once recorded, it only ever moves earlier, never later. Merchants segment on it in Mailchimp ("first purchase is today", "first purchase in the last 7 days").

**Success signal:** the requester builds a Mailchimp segment "first purchase date is in the last 7 days" for one merchant. It contains everyone whose first live purchase fell in that week and nobody who had bought before. When the same person buys again, their date doesn't change, whichever Stripe customer the order lands on. A scenario run shows one line per buyer with the stored date, and the recorded Mailchimp requests show the date being written once per person, not once per order.

## Affected users and systems

- **Merchants and their marketing teams** (the requester): they get a new field to segment on. The lab's three merchants are a coffee roaster, a bike shop and a pharmacy (`src/lab-environment.ts`).
- **Their buyers (end customers):** a purchase date is new personal data about them stored in Mailchimp. Their marketing status must not change because of this feature.
- **Mailchimp audiences:** a new merge field on members, plus some extra requests against a rate-limited API.
- **The sync** (the queue worker and customer sync): it handles the purchase events (`checkout.session.completed`, `invoice.paid`) that already reach it.
- **On-call:** a new kind of write that can fail.

## Constraints

- **Consent rules don't move.** This feature must not change who is subscribed. Only an actively ticked Checkout box is consent; everyone else is transactional; unsubscribed people stay unsubscribed and are never archived ([marketing-consent policy](../../ops/policies/marketing-consent.md), [SUP-4471](../../ops/support/SUP-4471.md), [SUP-4502](../../ops/support/SUP-4502.md)). The sync already gets the checkbox wrong today ([ENG-118](../../tickets/ENG-118-checkout-consent.md)). That fix belongs to ENG-118, not here, and this feature must not make it worse.
- **Mailchimp is rate-limited and fails.** It allows 10 simultaneous connections, returns 429s and transient 5xxs, and 400s are permanent ([Mailchimp docs](../../docs/vendors/mailchimp.md#rate-limits-and-errors)). Today the worker drops any event that gets a 429 (INC-2291) and logs it only at debug level. On Black Friday that was 600 dropped events (`ops/logs/2026-11-27.jsonl`, `queue.event.rate_limited`) and about a quarter of buyers missing ([error report](../../ops/errors/2026-11-27-black-friday.md)). A lost first-purchase write is worse than a missing field: the buyer's next order would record a *later* date as their first. No tight retry loops ([INC-2291](../../tickets/INC-2291-import-retry-storm.md)).
- **Failures must be visible** and alert per the [alerting standard](../../ops/runbooks/alerting.md): more than 5% failing over 15 minutes, at least 20 attempts, one alert per incident. "It's in the debug logs" doesn't count.
- **Time** goes through the injected `Clock` (CLAUDE.md).
- **What the app can ask Stripe:** customers and subscriptions, but not past payments or Checkout sessions ([Stripe docs](../../docs/vendors/stripe.md#api-calls-the-app-can-make)). So the app can't look up anyone's purchase history; it only knows the purchases it receives events for.

## Open questions

Answered from the repo:

1. *Who is "a person"?* The email address within one merchant's audience. Stripe splits guests into several customers; Mailchimp keys members by lowercased email. (Stripe and Mailchimp docs, linked above.)
2. *Per merchant or across merchants?* Per merchant. Each merchant has its own audience (`src/connections.ts`, [Mailchimp docs](../../docs/vendors/mailchimp.md#audiences-and-members)).
3. *Which events are purchases?* A completed Checkout (one-off or subscription) and a paid invoice: the events the sync already handles (`src/queue/worker.ts`, [Stripe docs](../../docs/vendors/stripe.md#webhook-events)).
4. *Does a free trial count?* A trial's Checkout has `amount_total: 0` and its first invoice is `0` ([Stripe docs](../../docs/vendors/stripe.md#checkout-session-cs_)). Nobody paid anything, so a free trial isn't a purchase; the first paid invoice is. (Inference from the docs; the spec should confirm it.)
5. *Do test-mode purchases count?* No. They are the merchant trying things out (`livemode: false`, [Stripe docs](../../docs/vendors/stripe.md#delivery-guarantees)).
6. *Date format?* Follow the existing `LAST_PAID_AT`: a `YYYY-MM-DD` date in UTC (`src/sync/customer-sync.ts`, ENG-097).
7. *May this change marketing status?* No. See the consent policy above.

Still open for the spec (the repo doesn't settle these):

8. **Buyers from before launch.** The app can't see purchases made before it starts recording, and Stripe's API as we use it can't list them. A loyal customer whose first order since launch gets recorded will look like a first-time buyer. What should the field mean for them, and what do merchants need to be told?
9. **Health merchants.** The pharmacy is `industry: "health"`. A dated purchase record at a pharmacy may count as sensitive (health) data under the FADP and GDPR. No policy in `ops/policies/` covers it and Legal hasn't been asked.
10. **Time zone.** UTC matches `LAST_PAID_AT`, but the merchants are Swiss: an order at 00:30 in Basel lands on the previous day's date.
11. **Zero-amount orders, refunds and merchant edits.** Does a 100%-discount order count as a purchase? Does a refunded first order still count? What happens to a date a merchant has typed or edited by hand in Mailchimp?
12. **Rollout:** on for every merchant, or per merchant?
