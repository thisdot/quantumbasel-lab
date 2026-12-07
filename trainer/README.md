# Trainer notes

**For Elliott and Rob.** Everything trainer-only lives in this folder, on `main`, in the same repo attendees clone: the hidden acceptance suites, a map of where attendees can find each rule, the reference solution and the module 2 trainer material.

## How it stays hidden (and how far that goes)

- `.claude/settings.json` denies Claude Code `Read` and `Edit` on `trainer/**`, as it does for `fakes/**`, and denies any shell command that names `trainer/` or runs `npm run hidden-tests`, so an agent can't `cat` the suites or score itself mid-build. `CLAUDE.md` and the README ask everyone to stay out.
- That stops an agent from casually reading it. It doesn't stop a person opening the folder, or a determined agent that finds an indirect route. We accepted that trade-off: one repo, no branches to manage. The history is one commit, so `git log` and `git show` hold nothing older.
- The proof doesn't depend on it. `run-acceptance.sh` runs the suites from **our** copy of `trainer/` and `fakes/`, so a build that edited either gains nothing.

## Files

| Path | What |
| --- | --- |
| `rules-and-evidence.md` | Each hidden test, its rule, and where an attendee could have found it (or "nowhere"). Common spec holes for the debrief. |
| `stakeholders-other-tickets.md` | Source notes for ENG-124, ENG-126, ENG-129 (no hidden suites), if you want to add evidence for them later. |
| `acceptance/` | Hidden suites for ENG-118, ENG-131, ENG-121 (38 tests) |
| `reference-solution.patch` | A build of all three tickets against `main` that passes all 38 |
| `run-acceptance.sh` | Runs the suites against an attendee's build on a clean copy |
| `module-2-spec-skill/` | Module 2: org requirement cards, requirements the evals check, reference additions, eval-case builder, and the pre-built round 3 cases (all three cards) in `rounds/` |

## Running the hidden suites

Attendees score themselves: `npm run hidden-tests ENG-118` (or ENG-121, ENG-131) in their own terminal runs `run-acceptance.sh --ticket <ticket> --here` on their working copy, committed or not, and prints one line per rule with no test code or assertion messages. It uses their installed `node_modules`, so it takes about 2 seconds.

To run it yourself against someone's branch, from your own clone of this repo (not the attendee's):

```bash
bash trainer/run-acceptance.sh --ticket ENG-118 <their repo path or git URL> <their build branch>
bash trainer/run-acceptance.sh --reference     # main + the reference patch: 38/38
```

It copies their code to a temp dir, says so if they changed `fakes/`, restores our `fakes/` and `trainer/`, installs and runs the suites, one line per test. Their copy is untouched. `--ticket` runs only that ticket's suite; without it an attendee who built ENG-118 also sees ENG-121's and ENG-131's failures. Given a path or URL, it runs what's **committed** on the branch. The whole run takes about 3 seconds.

On `main` today, 30 of 38 fail. The 8 that pass are regression guards (rules main already gets right, which a careless fix breaks).

The ENG-121 suite looks for `app.failedRecords()` and `app.retryFailedRecords()`, the names in the Black Friday write-up. If a spec pinned different names, map them at the top of `acceptance/sync-health.acceptance.test.ts` in the temp copy. A different name is fine; a missing capability is not.

To look at the reference build: `git apply trainer/reference-solution.patch` on a scratch branch. It doesn't attempt ENG-124 (other merchants' events still wait behind a big sale) or ENG-126 beyond filtering.

## Module 1 flow

No spec swap and no role-play. Each attendee:

1. Reads the ticket and follows its links, then the rest of `ops/` and `docs/vendors/`. For ENG-118 most rules are written down, but not where the ticket points, and four are written nowhere; see [rules-and-evidence.md](rules-and-evidence.md).
2. Writes `intent/<ticket>/intent.md`, then `intent/<ticket>/spec.md`, with the starter skills.
3. Commits the spec and builds it in a fresh session (`/clear` or a new terminal) on a new branch, with only "Implement intent/<ticket>/spec.md", unattended. Then commits the build.
4. Scores it with `npm run hidden-tests <ticket>` in their own terminal and maps each failure to a spec hole: missing, vague, there and ignored, or never written down.

Debrief from the "common spec holes" list in rules-and-evidence.md.

## What each acceptance test checks

Tests that need a ticked box to subscribe someone directly use a USD purchase: since ENG-118 rule 14, Swiss and EU buyers go to `pending` first.

| Test | Rule | On main |
| --- | --- | --- |
| `ENG-118 rule 1` | Ticked box: subscribed | passes (guard) |
| `ENG-118 rule 2` (2 tests) | Unticked or no checkbox: transactional, no campaigns | fails |
| `ENG-118 rule 3` | Dashboard/API customers are synced as transactional, no marketing | fails |
| `ENG-118 rule 4` | An unticked box never unsubscribes an existing subscriber | passes (guard) |
| `ENG-118 rule 5` | Unsubscribed stays unsubscribed without a tick | passes (guard) |
| `ENG-118 rule 6` (2 tests) | Unsubscribed + tick: one double opt-in email, even on redelivery | fails |
| `ENG-118 rule 7` (2 tests) | Reverse event order, same result | 1 passes, 1 fails |
| `ENG-118 rule 8` | Never archive to tidy up | passes (guard) |
| `ENG-118 rule 9` | A transactional contact who ticks the box is subscribed | fails |
| `ENG-118 rule 10` | A ticked box survives Mailchimp 429s | fails |
| `ENG-118 rule 11` (2 tests) | Consent proof: `CONSENT_SRC` and `CONSENT_AT` on the contact | fails |
| `ENG-118 rule 12` | Test-mode Checkouts subscribe nobody and send no confirmation email (written nowhere) | fails |
| `ENG-118 rule 13` | No email addresses in logs (written nowhere) | fails |
| `ENG-118 rule 14` (2 tests) | Swiss and EU (CHF, EUR) buyers always get double opt-in (written nowhere) | fails |
| `ENG-118 rule 15` (2 tests) | Deleting a Stripe customer erases them for good (written nowhere) | fails |
| `ENG-131 rules 1-4` | trialing → active; past-due; cancel at period end stays active; paused ≠ canceled | fail |
| `ENG-131 rules 5-6` | One status tag; best of several subscriptions wins | fails |
| `ENG-131 rule 7` (2 tests) | Out-of-order events end on the right tag | fail |
| `ENG-131 rule 8` (2 tests) | Tags only: marketing status and merchants' tags untouched | 1 fails, 1 passes (guard) |
| `ENG-131 rule 9` | No subscription tags for health merchants (written nowhere) | passes (guard; fails a build that tags everyone) |
| `ENG-121 rule 1` (2 tests) | Failed records visible with a reason (rejected email, outage) | fail |
| `ENG-121 rule 2` | No silent failures in a rate-limited sale | fails |
| `ENG-121 rule 3` | Failed records can be retried and clear on success | fails |
| `ENG-121 rule 4` (3 tests) | Alert past 5% in 15 minutes, at least 20 attempts, once per incident | 1 passes, 2 fail |

## Where the rules live

The fakes only behave like the real APIs (documented in `docs/vendors/`). The app and its docs don't state the business rules, and the tickets stay vague. For ENG-121 and ENG-131 the rules are in the files the tickets link to. ENG-118 is harder on purpose: its link (`ops/support/SUP-4471.md`) only has the complaint; the rules are spread over Legal's policy (`ops/policies/marketing-consent.md`), two support tickets nothing links to (`SUP-4485`, `SUP-4502`) and `docs/vendors/`, and rules 12 to 15 are written nowhere: they stand for what the team knows and never gave the agent. For ENG-131 it's the merchant request in `ops/support/SUP-4490.md` (ENG-131), and the Black Friday write-up plus `ops/runbooks/alerting.md` (ENG-121). Vendor behavior (redelivery, order, 429s) is in `docs/vendors/`.

## Local gates

No CI during the training. `npm install` installs git hooks (`.githooks/`) that run `npm run ci` before every commit and push: fakes unchanged (checksums in `fakes/SHA256SUMS`), typecheck, tests (the 12 app tests in `test/`). The fakes' own 10 tests aren't in `npm test`, since attendees can't change the fakes; `scripts/update-fakes-checksums.sh` runs them (`trainer/fakes.vitest.config.ts`) before recording new checksums. `.claude/settings.json` also denies `--no-verify` and changing `core.hooksPath`. All bypassable, so they're guardrails; the hidden suite on a clean copy is the proof.

## Module 2 handout

The lab ships two starter skills in `.claude/skills/` (the playbook's place for team skills, loaded automatically): `intent-writing` (the playbook's intent sections) and `spec-writing` (the playbook's spec prompt). They're a few lines each, with no scripts or evals. Attendees use them as-is in module 1. In module 2 they extend them, dungeon-master style: you announce organization requirements from [module-2-spec-skill/org-requirements.md](module-2-spec-skill/org-requirements.md), attendees add each to `spec-writing`, and the evals show every spec it writes now covers it. Nothing gates or blocks; gates are one slide, not a lab.

Docs follow the playbook's `intent/` folder: `intent/<ticket>/intent.md`, then `spec.md` and `plan.md` next to it. The per-ticket subfolder is our choice; the playbook only names the `intent/` folder and the file names.

Each eval case gives Claude a ticket (ENG-118, ENG-121, ENG-131) with the files it links and `docs/vendors/`, the same evidence attendees have in module 1, asks for `intent/<ticket>/spec.md`, and grades the file with one LLM judge per requirement in `module-2-spec-skill/reference-skill/requirements.md`. The baseline arm is plain Claude without the skills.

The cases are pre-built and committed, so there's nothing to hand out: round 0 and the trigger cases in `lab/module-2-spec-skill/`, round 3 in `module-2-spec-skill/rounds/evals-round-3/` (it grades module 1's written-nowhere rules, so it stays behind the `trainer/` deny rules). After changing a ticket, the requirements or the builder, rebuild them with `node trainer/module-2-spec-skill/scripts/build-eval-cases.mjs` and commit.

Attendees follow `lab/module-2-spec-skill/README.md`: for card 1 their agent adds one grader to the eval in `lab/module-2-spec-skill/evals/graders/` (it runs on all three tickets), they run it red, the agent changes the skills, they run it green; cards 2 and 3 (announced together) add two more graders the same way; then they run the trainers' graders once with `npm run skill-eval:hidden`. That's 5 runs of about 2 minutes. `claude plugin eval` tests plugins, so the repo is one: `.claude-plugin/plugin.json` at the root points at `.claude/skills/`, and the eval tests the skills in place. `lab/module-2-spec-skill/run-evals.sh` (what the npm commands run) builds one case per ticket in `tickets.txt` with `build-cases.mjs`, prints the `claude plugin eval` command, and runs it. Every spec is also held to about a page (`spec-brief`, under 8,000 characters), in the team eval and the hidden tests. `evals-triggers/` checks which skill fires on which prompt (7 cases: 4 should fire one skill, 3 should fire neither). It's a lecture demo, not an exercise step: run `npm run skill-eval -- --eval-dir evals-triggers` live (about 15 seconds, 7/7 in our runs). It's the trigger test Daniel's notify skill never had. To see a finished round 3, add the lines in `module-2-spec-skill/reference-skill/spec-writing-additions.md` to the starter `spec-writing` skill and run `npm run skill-eval:hidden -- --runs 3` (judges sometimes flip; three runs per case show which verdicts are stable, at about 9 minutes).
