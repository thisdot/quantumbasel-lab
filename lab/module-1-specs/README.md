# Module 1: Specs

> Draft. Exercise steps will be finalized before the training.

**Goal:** write a spec good enough that a fresh agent can build the ticket while nobody watches, and it comes back right.

## Setup

You don't need to know TypeScript, Stripe or Mailchimp. The app is just somewhere more realistic than a to-do app to work in; ask Claude (or a trainer) whenever something is unfamiliar.

Run Claude Code in a terminal (the VS Code terminal is fine), not the extension's chat panel: a few steps use `!` to run a command yourself inside Claude, and only the terminal version has that.

Pick a ticket: [ENG-118 Respect the newsletter checkbox in Checkout](../../tickets/ENG-118-checkout-consent.md), [ENG-131 Tag members with their subscription status](../../tickets/ENG-131-subscription-status-tags.md) or [ENG-121 We need to know when the sync breaks](../../tickets/ENG-121-sync-health.md). They're as vague as real tickets are.

Nobody will answer questions. Most of what the build has to get right is written down somewhere in this repo, though not always where the ticket points: look in the ticket, what it links to, the rest of `ops/` and `docs/vendors/`. Finding it is part of the job.

## Steps

1. **Get to a spec, your way.** Pick an approach. What matters is where you end up: a committed `intent/<ticket>/spec.md` that a fresh agent can build from with nothing else. Some ways to get there:
   - **Straight through.** Have Claude read the ticket, what it links to, `ops/` and `docs/vendors/`. Then use the team's skills: [`intent-writing`](../../.claude/skills/intent-writing/SKILL.md) for `intent/<ticket>/intent.md`, then `spec-writing` for `spec.md`.
   - **Interview.** Ask Claude to interview you about the ticket, one question at a time, and go and find each answer in the repo before it writes anything.
   - **Plan mode.** Explore and draft in plan mode (Shift+Tab). When you approve, have it write the spec, then clear the context so the build starts fresh.
   - Anything else you'd do at work.

   Whichever you pick, answer the intent's open questions that change the build; the rest can stay open (if the build needs one, it will pick an answer itself). Check what Claude tells you against the files, write each acceptance criterion as a check someone could run (an input and the expected result), and read the spec as the only thing the builder will get.
2. **Build it, hands off.** Commit the spec. Start a fresh session (`/clear`, or a new terminal) on a new branch and give it one instruction: *"Implement intent/<ticket>/spec.md."* Don't answer its questions with anything the spec doesn't say, and don't steer. Let it run until it says it's done.
3. **Commit the build.** The agent usually leaves its work uncommitted. Commit everything on the build branch (`git add -A && git commit -m "<ticket> build"`), so you can compare later builds against this one.
4. **Score it.** Run the hidden tests for your ticket yourself, in Claude with `!` or in your own terminal:
   ```bash
   ! npm run score eng-118
   ```
   Think of them as feedback you'd get after shipping: a bug report from production, or a reviewer's comments on the PR. You get one line per rule, passed or failed, and no test code. It takes a few seconds. Claude isn't allowed to run it or read the tests: the build has to stand on the spec alone.
5. **Find the hole.** For each failure, find the rule behind it in the repo, then look at your spec: was the rule missing, vague, or there and ignored by the build? Some rules aren't written down anywhere you could read. Those are the ones to talk about most. Then pick one miss and decide where it should live so the next run gets it without anyone writing it into a spec: in code, a check (a test, lint or CI), a skill, or a doc.
6. **Fix and score again.** Let Claude fix the failures (it sees the score output if you ran it with `!`), commit, and score again until it passes. Keep a note of where each fix's missing context should have lived.

## While you wait

- What do you know about this ticket that you'd never think to write down? Where does that knowledge live at your company?
- If a teammate built from your spec tomorrow, which line would they read differently than you meant it?
- Which of your acceptance criteria could a machine check today, and which need a human?
- Think of a recent bug at work. Was it a code problem or a missing-context problem?
- What would have to be true for you to approve a spec and walk away until the PR?

## What to notice

- How many failures were spec holes, and how many were the model?
- Which approach did you pick, and what did it find that another might have missed? Compare with someone who chose differently.
- Where were the rules you missed? In the ticket, a linked file, somewhere the ticket didn't point, the vendor docs, or nowhere at all?
- For each hidden test that failed, where should that context have lived so the agent had it without you?
