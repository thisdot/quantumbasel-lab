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
