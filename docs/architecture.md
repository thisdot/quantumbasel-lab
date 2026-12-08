# Architecture

The app keeps each merchant's Mailchimp audience in step with what happens in their Stripe account (customers, Checkout purchases, paid invoices), and offers Mailchimp actions to Stripe Workflows.

```
 Stripe ──webhook──▶ POST /webhooks/stripe ──enqueue──▶ processing queue
                                                            │ worker: 100 events/minute
                                                            ▼
                     customer.* / checkout.session.completed / invoice.paid ──▶ Mailchimp
 Stripe Workflows ──▶ custom action "Add Mailchimp tags" ───────────▶ Mailchimp
```

| Path | What it does |
| --- | --- |
| `src/app.ts` | Wires everything. `createApp()` is the entry point for the server, the tests and the scenario runner. |
| `src/webhooks/stripe-webhook.ts` | Receives Stripe webhooks, checks the signature (`signature.ts`) and queues every event from a connected account. |
| `src/queue/event-queue.ts` | The processing queue (first in, first out). |
| `src/queue/worker.ts` | Drains the queue in batches, retries failures, routes events by type. |
| `src/sync/customer-sync.ts` | What each event does in Mailchimp: customers and Checkout buyers are upserted as members (`FNAME`, `LNAME`, `STRIPE_ID`); paid invoices set `LAST_PAID_AT`. |
| `src/workflows/` | Custom actions for Stripe Workflows. |
| `src/connections.ts` | Which Stripe account maps to which Mailchimp audience. |
| `src/jobs.ts` | Scheduler. Production calls `runDueJobs()` every minute. |
| `src/clock.ts` | All time goes through `Clock`, so tests control it. |
| `src/observability/` | JSON-lines logger, counters, and the alert sink. |
| `src/stripe/`, `src/mailchimp/` | The two vendors' types. |
| `src/lab-interfaces.ts` | What tests and scenarios can do with the stand-ins for Stripe and Mailchimp (they live in `fakes/`, which isn't part of the app). |
| `src/lab-environment.ts` | Starts everything in one process with fake time and three example merchants (a coffee roaster, a bike shop and a pharmacy). |
| `src/scenarios/` | Realistic runs: `npm run scenario <name>`. |
| `src/explore/` | Step-by-step exploration: `npm run -s explore -- help`. Not part of the app; see `lab/module-3-agent-proof/explore.md`. |

## How the fakes work

Nothing leaves the process: no network, no servers, no API keys.

- **Time:** `FakeClock`. `env.advance(ms)` steps time a minute at a time and runs due jobs, so an hour or a night of activity takes milliseconds to test.
- **Stripe:** delivers signed webhooks straight to the app. Tests drive it like a merchant and their buyers would: `createCustomer`, `checkout` (with or without the newsletter checkbox, one-off or subscription), `renewSubscription`, `cancelSubscription`, `pauseSubscription`. `redeliver(id)` repeats an event (same id); `holdWebhooks()` / `releaseWebhooks("reverse")` deliver out of order; `emitNoise()` sends events the app doesn't use.
- **Mailchimp:** enforces statuses, the compliance rule and rate limits. `failNext(n, status)` injects failures. Every request is recorded (`calls()`, or a JSON-lines file in scenarios), so you can prove what the code asked Mailchimp to do.
- **Ops:** logs, alerts and metrics are files. `npm run scenario black-friday` writes them to `var/black-friday/`.

## Conventions

- Never use `Date.now()`, `setTimeout` or `setInterval` in `src/`. Use the injected `Clock` (`clock.now()`, `clock.sleep(ms)`; on the fake clock, `sleep` advances time instantly).
- Every vendor call can fail and can be rate-limited.
- Logs are structured: `logger.info("area.event_name", { fields })`.
