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

1. **Round 0.** Run the starter skill as it is; the cases check it against the team's criteria in `gates/spec-criteria.md`. Every case also runs once with no plugin:
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh
   ```
   The `W/OUT` column in the report is plain Claude writing the same specs with no skill. Which criteria do the specs miss? Add them to `spec-writing` and run again.
2. **Each new requirement.** Run its round first (`--eval-dir evals-round-1`, ...): the skill doesn't know it yet. Add the requirement to `spec-writing`, run again, and compare.
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --eval-dir evals-round-1
   ```
   Then run the earlier rounds again. Did your edit change anything else?
3. **Check that the skills fire.** A skill that writes great specs is no use if Claude doesn't reach for it, or reaches for it when you only asked a question. The organization's knowledge ends up spread over several skills, so the right one has to fire every time:
   ```bash
   bash lab/module-2-spec-skill/run-evals.sh --eval-dir evals-triggers --ablation none
   ```
   Claude decides from the skill's `description` alone, not its body, so a miss is fixed in the description. Then add one prompt of your own that should fire a skill and one that shouldn't, and run again.
4. While you iterate, run one ticket without the baseline: add `--case ENG-118 --ablation none`.
5. **Write an eval yourself.** Pick something your skill should always do (for example, an intent never proposes a solution) and add a case for it, by hand in an `evals*/` folder.

`--scaffold` runs each case's `scaffold.sh`, which only writes the ticket and the files it links into the run's empty workspace. Read one before you trust it.
