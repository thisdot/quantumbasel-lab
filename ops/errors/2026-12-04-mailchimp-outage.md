# Mailchimp outage: Friday afternoon buyers missing

Written up by on-call (Nadia), 2026-12-07.

Mailchimp's API returned `503 Service Unavailable` on Friday 4 Dec from about 14:08 to 14:55 CET (their status page: "Elevated API errors, US and EU data centers"). Nobody noticed until Rheinhafen Coffee asked about missing buyers that evening (SUP-4509).

## What happened

- Each event the worker processed during the outage failed, was retried twice a minute apart, and was then dropped: 29 `queue.event.dropped` warnings in `ops/logs/2026-12-04.jsonl`, 14:13 to 14:52 CET, all with `503 Service Unavailable`.
- The warnings carry only the event id and the error. To find out which customer and merchant they belong to, I had to match event ids against Stripe's event log by hand.
- All 29 belong to Rheinhafen Coffee orders (customer created + Checkout completed). 13 of the 14 Coffee buyers in that window never reached Mailchimp. Jura Bikes and Rhein-Apotheke had no orders in those 47 minutes; they were lucky, not protected.
- In `ops/metrics/daily.csv`, 4 Dec has 29 fewer `queue.event.processed` than `webhook.queued`. Nothing watches that either.
- No alert fired. We don't have alerts on the sync.

## What we did

- Re-entered the 13 Coffee buyers in Mailchimp by hand on Monday morning from a Stripe export.
- Checked the other merchants by matching event ids: nothing of theirs was dropped.

## Notes

- A 47-minute vendor outage cost us buyers permanently because three attempts over two minutes is the whole retry budget.
- Same pattern as Black Friday (`2026-11-27-black-friday.md`): the failures are only visible to someone who goes looking.
- Related: ENG-121.
