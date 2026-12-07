# Module 2: Grow the spec skills, and prove it with evals

In module 1 you used the lab's starter skills, [`intent-writing`](../../.claude/skills/intent-writing/SKILL.md) and [`spec-writing`](../../.claude/skills/spec-writing/SKILL.md), in `.claude/skills/`. They're a few lines each, a starting point. Now you'll own them.

**Goal:** when the organization changes what it needs from every spec, change it in one place, and prove every spec Claude writes now covers it. The skill doesn't judge or block anything; it informs.

## What's here

| Path | What |
| --- | --- |
| `.claude/skills/intent-writing/`, `.claude/skills/spec-writing/` | The starter skills. Claude Code loads them automatically in this repo. |
| `run-evals.sh` | What `npm run skill-eval` runs. `claude plugin eval` tests plugins, and this repo is one: [`.claude-plugin/plugin.json`](../../.claude-plugin/plugin.json) points at `.claude/skills/`, so your skills are tested in place. The script builds one case per ticket from `evals/` (into `built-cases/`), prints the `claude plugin eval` command, and runs it. Results go to `results/`. |
| `evals/` | The lab's eval, which you'll add graders to. `prompt.md` asks Claude for a spec; `graders/` checks the spec it wrote against each requirement, one at a time, and that it stays short (`spec-brief.md`, under 8,000 characters); `tickets.txt` lists the three tickets it runs on (ENG-118, ENG-121, ENG-131). `{{TICKET}}` in the prompt and graders is filled in per ticket. The trainers' own graders for the new requirements (`--hidden-tests`) are kept with the trainers' material, because they'd give module 1 away; `npm run skill-eval:hidden` runs them for the check at the end, so there's nothing to download. |
| `evals-triggers/` | Shown in the lecture, not part of the exercise: short prompts that should fire `intent-writing` or `spec-writing`, and prompts that should fire neither. Try it any time with `npm run skill-eval triggers` (about 15 seconds). |

## How it runs

The organization's requirements will change while you work. When a trainer says so, you unlock a new requirement, written the way it would reach you at work: blind spots like the ones module 1's hidden tests showed you, now written down for you. You work test first, and your agent does the writing: it adds a grader for the situation to the eval, you review it and watch it fail, then it changes the skills until the grader passes. Your job is to steer and review. Wherever the requirement ends up (a line in `spec-writing`, a reference file in the skill's folder that the skill points to, or a skill of its own), keep it under `.claude/skills/`. To save time today it's fine to put all three in `spec-writing`, even where you'd give a rule its own skill at work: the eval copies that folder, and nothing else from the repo, so a pointer to a doc elsewhere won't be there (a plugin you share with other teams wouldn't carry it either).

**You run two kinds of command yourself; your agent is blocked from them:** `npm run unlock` (hands out each requirement when the trainer says so) and `npm run skill-eval:hidden` (the trainers' check at the end). Run them with `!` in front in Claude Code's prompt, or in your own terminal. Use Claude Code in a terminal for this exercise, so `!` works.

**Before you start, open one grader,** for example [`evals/graders/req-04-obligations-are-explicit.md`](evals/graders/req-04-obligations-are-explicit.md). It's the template for every grader you'll add: the front matter says it's an LLM judge (`type: llm`) and points it at the spec (`path: intent/{{TICKET}}/spec.md`); the body judges only one requirement, says what passes and what fails, and lets an explicit open question pass. Everything else, including `npm run skill-eval`, you or your agent can run.

1. **The first new requirement, test first.** When the trainer says so, run `npm run unlock module-2-1` yourself (your agent can't). It prints the requirement and saves it in `lab/module-2-spec-skill/requirements/`. Read it yourself before you hand it to your agent. Ask your agent to add a grader to the eval for it, for example: "Add a grader to the eval for the requirement in lab/module-2-spec-skill/requirements/." The agent adds one grader to `evals/graders/`, next to the others, and it runs on all three tickets. The easiest start is a copy of one of the `req-*.md` files with the requirement changed; keep `{{TICKET}}` in its `path:`. Keep the lab's `req-*.md` graders: they check the criteria in `gates/spec-criteria.md`, which the starter skill already meets, so every run also confirms the agent's edits didn't break them. Read the grader and ask three questions: does it check what the situation actually needs? Would a spec that ignores it fail? Does a spec that says why it doesn't apply, or names it as an open question, still pass? The lab's graders allow that, and so do the trainers'; a grader that doesn't will be stricter than theirs. Run it and watch it fail:
   ```bash
   npm run skill-eval
   ```
   Then ask your agent to change the skills until it passes, for example: "Change the skills in .claude/skills/ so specs cover this requirement. Keep it short." Run it again. Look at what it changed and where (`git diff .claude/skills/`).
2. **Two more at once.** When the trainer says so, run `npm run unlock module-2-2`: it adds the next two requirements together. Same loop: add one grader to the eval for each, and run the same command. Both new graders should fail, and your first requirement's grader should still pass: it now checks that the new edits didn't break it.
3. **Check against the trainers' graders.** These cover all three new requirements:
   ```bash
   npm run skill-eval:hidden
   ```
   It prints the path of its HTML report, which is written next to the trainers' graders; open it in your browser.
   If your skills pass your graders but fail these, your grader asked for less than the requirement, and the agent made the skill pass a weak test. **Fix it test first, like the rest:** tighten your own grader until it fails on the same specs, then change the skill until both pass. Don't ask the agent to make the trainers' graders pass: outside the lab there are no trainers' graders, only yours. If time allows, take one line out of the skills and rerun the eval: if nothing fails, the line isn't earning its place. Every line in a skill is read on every run.

While you iterate, `npm run skill-eval ENG-118` runs one ticket instead of three.

Each run takes about 2 minutes. It exits with an error whenever a case doesn't pass; that's expected before the skills know a requirement. Open the HTML report it prints (in `results/`) to see each grader's verdict. A judge sometimes flips on the same spec: if one requirement fails once after passing, run it again before you change the skill. To tell a real failure from noise, `npm run skill-eval 3` runs each ticket three times (`npm run skill-eval ENG-121 3` for one ticket) (a few minutes longer).

Each run starts in an empty workspace with only the ticket, the files its `links:` line names, `docs/vendors/` and `gates/spec-criteria.md`, copied from this repo by `build-cases.mjs`. Your skills come from `.claude/skills/` as they are when the run starts; nothing else from the repo is there.

## While you wait

- Did you trust the grader your agent wrote? What would make you trust it more?
- Which of your clients' rules (pharma, banking, energy) belong in every spec, and which only in one team's?
- Is this requirement best as a line in a skill, a check in code, or a test? Why?
- How many lines did your skill grow, and who will maintain them in six months?
- If two teams wrote graders for the same rule, how would you know they agree?

## What to notice

- Where did each requirement end up (a line, a reference file, a skill of its own), and why? Compare with someone who chose differently.
- How close were your graders to the trainers'? Where did a weak grader let a weak skill pass?
- Which of them could be a check or code instead of a line, such as a test that a deleted customer is never re-added?
