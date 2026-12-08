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
