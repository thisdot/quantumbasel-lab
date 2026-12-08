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
