# Intent: Explore the lab like a curious user (module 3, piece 1 of 4)

## Problem

Tests and the scripted scenarios only check what someone already thought of. The bugs that hurt this product sit where nobody looked: repeated and out-of-order webhooks, Mailchimp rate limits and outages, consent that changes mid-flow, time passing. Today an agent can only reach those situations by writing a test or replaying a fixed scenario, so it can't take one step, look at what happened and choose the next. In the dry run, exploring by hand found 14 real bugs the specs never mentioned, but nothing in the repo lets an agent do that unattended, and nothing tells it where to look or what to do with a find.

## Proposed outcome

1. An agent can drive the running lab one step at a time from the command line, in the spirit of `stripe trigger`: fire Stripe events, advance the fake clock, inject Mailchimp failures, and inspect Mailchimp state, logs and alerts between steps.
2. An exploratory-testing skill steers that session: where bugs in this product tend to hide, what to check after each step, when to stop, and that every real find becomes a failing test before it counts.
3. The skill has evals, so a change to it can be shown to keep or improve what it finds and how it triggers.
4. Each exploration leaves a record a reviewer can check without rerunning it: the steps taken, what was observed, and the finds with their failing tests.

## Affected users and systems

- Attendees and the agents they run, in exploration sessions and in the verify stage of the module 3 workflow (`intent/m3-connect/`).
- The PR proof writer (`intent/m3-prove/`), which cites exploration results as evidence.
- The lab's own surface: `createApp()`, the lab environment and `src/lab-interfaces.ts`.

## Constraints

- Drives the app only through `createApp()` and what `src/lab-interfaces.ts` exposes. `fakes/`, `trainer/` and `demo/` are not read or changed.
- All time goes through the injected `Clock`; no network and no API keys, same as the rest of the lab.
- State must carry across separate commands in one session, and a session must be resettable to a known start.
- Exploration finds bugs; it is not a gate. A find without a failing test is a lead, not a result.
- When a find is a kind of mistake a test, type or lint rule could catch every time, prefer adding that check over adding guidance to the skill. The skill covers only what no tool can decide.
- The skill must stay small enough to load alongside the intent and spec skills, and must not encode the hidden tests' rules.
- Evals follow the module 2 convention (graders and trigger cases) so they run the same way.
- Finished in a training session: an exploration of one ticket should take minutes, not an hour (dry run: about 4 to 6 minutes).

## Open questions

- Does the session live in one long-running process, or is state saved between short commands?
- What is the minimum set of verbs on day one (trigger, clock, fail, state, logs, alerts, reset), and which event types must `trigger` cover first?
- Where do exploration records go: `var/<session>/` like scenarios, or next to the intent?
- What does an eval of an exploring skill grade: bugs found on a seeded build, quality of the failing tests, triggering, or all three?
- Should exploration be able to replay a recorded session, so a find can be shown again?
