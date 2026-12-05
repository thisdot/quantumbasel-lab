# Module 2: Grow the spec skills, and prove it with evals

> Draft. Exercise steps will be finalized before the training.

In module 1 you used the team's starter skills, [`intent-writing`](../../.claude/skills/intent-writing/SKILL.md) and [`spec-writing`](../../.claude/skills/spec-writing/SKILL.md), in `.claude/skills/`. They're a few lines each, a starting point. Now you'll own them.

**Goal:** when the organization changes what it needs from every spec, change it in one place, and prove every spec Claude writes now covers it. The skill doesn't judge or block anything; it informs.

## What's here

| Path | What |
| --- | --- |
| `.claude/skills/intent-writing/`, `.claude/skills/spec-writing/` | The starter skills. Claude Code loads them automatically in this repo. |
| `run-evals.sh` | Runs the evals against your copy of the skills. `claude plugin eval` needs a plugin, so it wraps a copy of the skills and the eval cases in a throwaway one; your files aren't changed. Results go to `results/`. |
| `evals/` | Round 0's eval cases. Each case gives Claude a ticket and the files it links, asks for a spec, and checks the spec it wrote against each requirement, one at a time. Rounds 1 to 3 (`--eval-dir evals-round-N`) are kept with the trainers' material, because they'd give module 1 away; `run-evals.sh` picks them up, so there's nothing to download. |
| `evals-triggers/` | Short prompts that should fire `intent-writing` or `spec-writing`, and prompts that should fire neither. Each checks only which skill Claude reached for. |

## How it runs

The organization's requirements will change while you work. A trainer will announce a new one.

1. **Round 0.** Run the starter skill as it is, with a baseline: every case also runs once with no skills, so you see what the skill adds.
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --baseline
   ```
   The cases check each spec against the team's criteria in `gates/spec-criteria.md`. The `W/OUT` column in the report is plain Claude. Which criteria do the specs miss? Add them to `spec-writing` and run again (without `--baseline` from here on; it doubles the wait).
2. **Each new requirement.** Run its round first: the skill doesn't know it yet. Add the requirement to `spec-writing` in one or two lines, run again, and compare.
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --eval-dir evals-round-1
   ```
   Then run the earlier rounds again. Did your edit change anything else?
3. **Check that the skills fire.** A skill that writes great specs is no use if Claude doesn't reach for it, or reaches for it when you only asked a question. The organization's knowledge ends up spread over several skills, so the right one has to fire every time:
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --eval-dir evals-triggers
   ```
   Claude decides from the skill's `description` alone, not its body, so a miss is fixed in the description. Then add one prompt of your own that should fire a skill and one that shouldn't, and run again.
4. While you iterate, run one ticket: add `--case ENG-118`.
5. **Write an eval yourself.** Pick something your skill should always do (for example, every open question names who must answer it) and add a case for it. Copy a case folder from `evals/` into a new `evals-mine/` folder, change `name:` in `case.yaml`, and add a grader file in `graders/` (copy one of the `req-*.md` files and change the requirement). Run it with `--eval-dir evals-mine`.

Each run takes about 3 minutes. The script exits with an error whenever a case doesn't pass; that's expected before you've added a requirement. Open the HTML report it prints (in `results/`) to see each grader's verdict. A judge sometimes flips on the same spec: if one requirement fails once after passing, run it again before you change the skill.

Each case's `scaffold.sh` writes the ticket, the files it links, `docs/vendors/` and `gates/spec-criteria.md` into the run's empty workspace; nothing else from the repo is there. Read one before you trust it.
