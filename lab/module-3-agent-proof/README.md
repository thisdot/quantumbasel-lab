# Module 3: Agent proof

> Draft. Exercise steps will be finalized before the training.

**Goal:** make the build prove it's done. Turn the spec's acceptance criteria into checks that run without you, and use recorded calls to show what the code actually did.

## Tools in the repo

- `src/lab-environment.ts` starts the whole system in one process with fake time. `env.advance(60 * MINUTE)` runs an hour in milliseconds.
- `env.stripe` acts like merchants and buyers (`checkout`, `renewSubscription`, `cancelSubscription`, ...). `redeliver(id)` repeats an event, `holdWebhooks()` / `releaseWebhooks("reverse")` deliver out of order, `emitNoise()` floods the queue. Everything you can call is in `src/lab-interfaces.ts`.
- `env.mailchimp.failNext(n, 429)` injects rate limits and `startOutage()` / `recover()` simulate an outage; `calls()` returns every request the app made. In scenarios the same record goes to `var/<scenario>/mailchimp.calls.jsonl`.
- `npm run scenario -- black-friday` replays a bad day and writes logs, calls and alerts to `var/`.

## Steps (draft)

1. Take your module 1 spec. For each acceptance criterion, write a test against `createLabEnvironment()`.
2. Run them against `main`. They should fail for the right reasons.
3. Re-run your module 1 build with the spec plus these tests. Compare with the first attempt.
4. Read the Mailchimp call record for both builds. What did each one actually do?
