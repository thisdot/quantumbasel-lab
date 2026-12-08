# Module 1: AI-native flow

> Draft. Exercise steps will be finalized before the training.

**Goal:** write a spec good enough that a fresh agent can build the ticket while nobody watches, and it comes back right.

## Setup

You don't need to know TypeScript, Stripe or Mailchimp. The app is just somewhere more realistic than a to-do app to work in; ask Claude (or a trainer) whenever something is unfamiliar.

Run Claude Code in a terminal (the VS Code terminal is fine), not the extension's chat panel: a few steps use `!` to run a command yourself inside Claude, and only the terminal version has that.

The tickets: [ENG-118 Respect the newsletter checkbox in Checkout](../../tickets/ENG-118-checkout-consent.md), [ENG-131 Tag members with their subscription status](../../tickets/ENG-131-subscription-status-tags.md) or [ENG-121 We need to know when the sync breaks](../../tickets/ENG-121-sync-health.md). They're as vague as real tickets are.

Nobody will answer questions. Most of what the build has to get right is written down somewhere in this repo, though not always where the ticket points: look in the ticket, what it links to, the rest of `ops/` and `docs/vendors/`. Finding it is part of the job.

## Steps

You have 50 minutes, then 25 minutes of discussion.

1. **Pick a ticket.**
2. **Read the ticket** and understand it with Claude's help. Choose how you'll get to a spec:
   - **Straight through with the starter skills.** Have Claude read the ticket, what it links to, `ops/` and `docs/vendors/`, then use [`intent-writing`](../../.claude/skills/intent-writing/SKILL.md) and `spec-writing` for steps 3 and 4.
   - **Have Claude interview you.** One question at a time, and it goes and finds each answer in the repo before it writes anything.
   - **Plan mode** (Shift+Tab or `/plan`). When you approve, have it write the intent and spec, then clear the context so the build starts fresh.
   - **Your own way**, whatever you'd do at work.
3. **Write the intent** to `intent/<ticket>/intent.md`, for example with the starter `intent-writing` skill. Answer the open questions that change the build; the rest can stay open (if the build needs one, it will pick an answer itself).
4. **Write the spec** to `intent/<ticket>/spec.md`. Write each acceptance criterion as a check someone could run (an input and the expected result). Check what Claude tells you against the files, and read the spec as the only thing the builder will get. Commit it.
5. **Build it, hands off.** Start a fresh session (`/clear`, or a new terminal) on a new branch and give it one instruction: *"Implement intent/<ticket>/spec.md."* Don't answer its questions with anything the spec doesn't say, and don't steer. Let it run until it says it's done. The agent usually leaves its work uncommitted, so commit everything on the build branch (`git add -A && git commit -m "<ticket> build"`) to compare later builds against this one.
6. **See what came back.** Run the hidden tests for your ticket yourself, in Claude with `!` or in your own terminal:
   ```bash
   ! npm run hidden-tests eng-118
   ```
   (or your ticket's ID). Think of them as your stand-in for PR review and bugs from production. You get one line per rule, passed or failed, and no test code. It takes a few seconds. Claude isn't allowed to run it or read the tests: the build has to stand on the spec alone.
7. **Find the holes.** For each failure, find the rule behind it in the repo, then look at your spec: was the rule missing, vague, or there and ignored by the build? Some rules aren't written down anywhere you could read. Those are the ones to talk about most.
8. **Fix and run the hidden tests again** until it passes. Let Claude fix the failures (it sees the hidden-test output if you ran it with `!`), commit, and run the hidden tests again.

## While you wait

1. If a teammate built from your spec tomorrow, which line would they read differently than you meant it?
2. Which of your acceptance criteria could a machine check today, and which need a human?
3. Think of a recent bug at work. Was it a code problem or a missing-context problem?
4. What would have to be true for you to approve a spec and walk away until the PR?

## Discussion

1. How did your build score on the first attempt?
2. Where did you find the missing context or rules?
3. For each hidden test that failed, where should that context have lived?
4. Which spec approach did you pick, and how did it go?
