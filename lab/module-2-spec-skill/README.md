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
| `evals-triggers/` | Shown in the lecture, not part of the exercise: short prompts that should fire `intent-writing` or `spec-writing`, and prompts that should fire neither. Try it any time with `--eval-dir evals-triggers` (about 15 seconds). |

## How it runs

The organization's requirements will change while you work. A trainer will bring you a situation, the way it would reach you at work. Decide what it means for every spec from now on, how to say it, and where it lives: a line in `spec-writing`, a reference file in the skill's folder that the skill points to, or a skill of its own. Keep it under `.claude/skills/`: the evals copy that folder, and nothing else from the repo, so a pointer to a doc elsewhere won't be there (a plugin you share with other teams wouldn't carry it either).

1. **Round 0.** Run the starter skill as it is, with a baseline: every case also runs once with no skills, so you see what the skill adds.
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --baseline
   ```
   The cases check each spec against the team's criteria in `gates/spec-criteria.md`. The `W/OUT` column in the report is plain Claude. Which criteria do the specs miss? Teach them to the skills and run again (without `--baseline` from here on; it doubles the wait).
2. **The first new requirement.** A trainer brings the situation. Run its round first: the skills don't know it yet. Teach them, your way, run again, and compare.
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --eval-dir evals-round-1
   ```
3. **Two more at once.** The trainer brings the next two situations together. Same loop, one round for both: run it, teach the skills, run it again.
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --eval-dir evals-round-3
   ```
   Each round's cases also check every earlier requirement, so this run catches it if a new line broke an old one.
4. **Write an eval yourself.** Pick something your skill should always do (for example, every open question names who must answer it). Teach it to the skills, then add a case that checks it: copy a case folder from `evals/` into a new `evals-mine/` folder, change `name:` in `case.yaml`, and add a grader file in `graders/` (copy one of the `req-*.md` files and change the requirement). Run it once:
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --eval-dir evals-mine
   ```
   Then take the line out of the skill and run it again. If the score doesn't drop, the line isn't earning its place: leave it out. Every line in a skill is read on every run.

While you iterate, add `--case ENG-118` to run one ticket instead of three.

Each run takes about 3 minutes. The script exits with an error whenever a case doesn't pass; that's expected before you've added a requirement. Open the HTML report it prints (in `results/`) to see each grader's verdict. A judge sometimes flips on the same spec: if one requirement fails once after passing, run it again before you change the skill.

Each case's `scaffold.sh` writes the ticket, the files it links, `docs/vendors/` and `gates/spec-criteria.md` into the run's empty workspace; nothing else from the repo is there. Read one before you trust it.

## What to notice

- Where did each requirement end up (a line, a reference file, a skill of its own), and why? Compare with someone who chose differently.
- Which of them could be a check or code instead of a line, such as a test that a deleted customer is never re-added?
