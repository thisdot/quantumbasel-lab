# Module 1: Specs

> Draft. Exercise steps will be finalized before the training.

**Goal:** write a spec good enough that a fresh agent can build the ticket while nobody watches, and it comes back right.

## Setup

Pick a ticket: [ENG-118 Respect the newsletter checkbox in Checkout](../../tickets/ENG-118-checkout-consent.md), [ENG-131 Tag members with their subscription status](../../tickets/ENG-131-subscription-status-tags.md) or [ENG-121 We need to know when the sync breaks](../../tickets/ENG-121-sync-health.md). They're as vague as real tickets are.

Nobody will answer questions. Most of what the build has to get right is written down somewhere in this repo, though not always where the ticket points: look in the ticket, what it links to, the rest of `ops/` and `docs/vendors/`. Finding it is part of the job.

## Steps

1. **Read what's there.** The ticket and everything it links to, then `ops/` and `docs/vendors/`. Use Claude to help, and check what it tells you against the files.
2. **Write the intent.** Ask Claude for `intent/<ticket>/intent.md`; the team's `intent-writing` skill ([`.claude/skills/intent-writing/`](../../.claude/skills/intent-writing/SKILL.md)) gives the shape. Answer its open questions from the files.
3. **Write the spec.** Ask Claude for `intent/<ticket>/spec.md`; the `spec-writing` skill says what a spec here covers. Read it critically: it's the only thing the builder will get.
4. **Build it, hands off.** Commit the spec. Start a fresh session (`/clear`, or a new terminal) on a new branch and give it one instruction: *"Implement intent/<ticket>/spec.md."* Don't answer its questions with anything the spec doesn't say, and don't steer. Let it run until it says it's done.
5. **Commit the build.** The agent usually leaves its work uncommitted. Commit everything on the build branch (`git add -A && git commit -m "<ticket> build"`), so you can compare later builds against this one.
6. **Score it.** In your own terminal, not in Claude, run the trainers' hidden checks for your ticket:
   ```bash
   npm run score ENG-118
   ```
   You get one line per rule, passed or failed, and no test code. It takes a few seconds. Claude isn't allowed to run it: the build has to stand on the spec alone.
7. **Find the hole.** For each failure, find the rule behind it in the repo, then look at your spec: was the rule missing, vague, or there and ignored by the build? Some rules aren't written down anywhere you could read. Those are the ones to talk about most.

## What to notice

- How many failures were spec holes, and how many were the model?
- Where were the rules you missed? In the ticket, a linked file, somewhere the ticket didn't point, the vendor docs, or nowhere at all?
- Could you tell whether the build was done without the hidden suite? (That is module 3.)
