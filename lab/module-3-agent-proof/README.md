# Module 3: Agent proof

> Draft. Exercise steps will be finalized before the training.

**Goal:** have an agent find the bugs nobody specified in your module 1 build, and turn each find into a failing test, then a fix, so the PR carries the proof.

## What the app gives you to work with

- `src/lab-environment.ts` starts the whole system in one process with fake time. `env.advance(60 * MINUTE)` runs an hour in milliseconds.
- `env.stripe` acts like merchants and buyers (`checkout`, `renewSubscription`, `cancelSubscription`, ...). `redeliver(id)` repeats an event, `holdWebhooks()` / `releaseWebhooks("reverse")` deliver out of order, `emitNoise()` floods the queue. Everything you can call is in `src/lab-interfaces.ts`.
- `env.mailchimp.failNext(n, 429)` injects rate limits and `startOutage()` / `recover()` simulate an outage; `calls()` returns every request the app made. In scenarios the same record goes to `var/<scenario>/mailchimp.calls.jsonl`.
- `npm run scenario -- black-friday` replays a bad day and writes logs, calls and alerts to `var/`.

Nothing for exploratory testing is prebuilt. Building it is part of the exercise.

## Steps (draft)

1. **Ask your agent for a way to enable exploratory testing of the app,** however you and the agent choose.
2. **Write your exploratory-testing skill:** what could go wrong in this product, what to check, and that every real find becomes a failing test.
3. **Explore your module 1 build.** Fresh session, hands off, with only your intent. An exploration took about 4 to 6 minutes per ticket in the dry run.
4. **Sort the finds.** Which are real bugs, which are noise, and would the hidden tests have caught any of them?
5. **Prove and fix one.** Turn one real find into a failing test, then have the agent fix the code. Check that the test fails on your module 1 build, then run `npm run hidden-tests` for your ticket again (for example `npm run hidden-tests eng-118`).

## While you wait

- Before you look: what would you try first to break this build? Did the agent try it?
- Which of the agent's finds would a code reviewer have caught, and which would they never see?
- What evidence would you want attached to a PR to merge it without rerunning anything yourself?
- Which kinds of bugs did exploration miss entirely, and why?
- Where in your own systems would a fake like ours (Stripe, Mailchimp, the clock) unlock this?

## What to notice

- Which way did you choose to explore the app, and how did it change what the agent found and how easily you could check its evidence? Compare with someone who chose differently.
- What did exploration find that your spec and the hidden tests didn't? What did it miss, and where would that rule have to live?
- Which finds would you want checked on every PR, and which only before a release?
