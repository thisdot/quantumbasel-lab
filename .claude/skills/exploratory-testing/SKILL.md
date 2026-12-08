---
name: exploratory-testing
description: Use when asked to explore, probe, try to break, or do exploratory testing of a build or change in this lab, rather than run the existing tests.
---

Find what the build gets wrong, not confirm what it gets right. The build's own tests only check what its builder thought of.

**Start from what was wanted.** Read `intent/<ticket>/intent.md`, the ticket, the files it links, and `docs/vendors/`. Skip the spec and the build's tests: they hold the builder's assumptions, which are what you're testing. Write down, before probing, the outcomes the change must deliver and what must always hold, each with the file that says so.

**Drive the lab one step at a time** with `npm run -s explore -- <command>` (`help` lists everything; add `--json` to parse output). Use `--session <ticket>`; start with `start --rate-limit 60` unless the question needs another limit. Each step prints what it caused. After every step, ask: did Mailchimp end up as the docs and intent say for each person shown? Did anything fail, and did the app retry, log a warning or alert, or go quiet? Is anything still in the queue? Then choose the next step from what you saw.

**Where bugs hide here** (try each that can reach the change):
- the same event twice (`redeliver`) and events out of order (`hold-webhooks`, `release-webhooks --reverse`)
- Mailchimp failing: `mailchimp fail` with 429, 400 and 503, and `mailchimp outage` then `recover`
- time: `advance` past every delay, retry or window the intent or docs mention
- people already in the audience in each status the vendor docs list, and people who change their mind mid-flow (`mailchimp unsubscribe`, `mailchimp confirm-opt-in`)
- every merchant, test mode (`--test-mode`), customers without an email (`trigger customer.created --email none`), one email on several customers
- bursts (`trigger noise --count 200`, many buyers) under a low rate limit

**Judge with evidence, not the app's word:** `member`, `calls`, `emails` and `mailchimp send-campaign` show what people experience; `logs` and `alerts` show what on-call would see. A find is a mismatch between that evidence and something you wrote down with its source. Where the sources don't say, it's an open question, not a find.

**A find counts only with a failing test.** Record leads as you go: `find --title "<what is wrong>" --step <n>`. For each real one, write a test in `test/explore-<ticket>.test.ts` that reproduces it with `createLabEnvironment()` (the same calls the steps made), then `find --title ... --test <file> --test-name <name>`; it is recorded only if the test fails now. Don't fix the code while exploring.

**Prefer a check over a rule.** If a find is a kind of mistake a test, type or lint rule could catch every time, propose that check rather than a line in this skill.

**Stop** when every outcome you wrote down has been probed with failures, repeats and time, or after about 40 steps. Finish with `report --session <ticket> --output intent/<ticket>/exploration.md` and summarize: finds with tests, leads, and what you didn't try.
