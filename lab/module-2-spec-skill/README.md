# Module 2: Grow the spec skills, and prove it with evals

In module 1 you used the lab's starter skills, [`intent-writing`](../../.claude/skills/intent-writing/SKILL.md) and [`spec-writing`](../../.claude/skills/spec-writing/SKILL.md), in `.claude/skills/`. They're a few lines each, a starting point. Now you'll own them.

**Goal:** when the organization changes what it needs from every spec, change it in one place, and prove every spec Claude writes now covers it. The skill doesn't judge or block anything; it informs.

## What's here

| Path | What |
| --- | --- |
| `.claude/skills/intent-writing/`, `.claude/skills/spec-writing/` | The starter skills. Claude Code loads them automatically in this repo. |
| [`evals/`](../../evals/) (repo root) | The skills' eval, which you'll add graders to. `claude plugin eval` tests plugins, and this repo is one: [`.claude-plugin/plugin.json`](../../.claude-plugin/plugin.json) points at `.claude/skills/`, so your skills are tested in place, and `evals/` is where `claude plugin eval` looks by default. It holds one case. |
| `evals/ENG-118/` | The case. `prompt.md` asks Claude for ENG-118's spec. `case.yaml` names `setup.sh`, which copies the ticket, the files its `links:` line names, `docs/vendors/` and `gates/spec-criteria.md` into the run's empty workspace. `graders/` holds one grader so far, `spec-length.md`: a regex that fails a spec over 8,000 characters, the same limit the starter spec skill's hook (`check-spec-length.mjs`) enforces each time Claude writes the spec. Graders can't run scripts, so the limit is written in both. You'll add the rest. |
| `evals-triggers/` | Shown in the lecture, not part of the exercise: prompts that should fire `intent-writing` or `spec-writing`, and prompts that should fire neither. Run it any time with `claude plugin eval . --eval-dir lab/module-2-spec-skill/evals-triggers --scaffold --ablation none --runs 1 --concurrency 7 --no-publish` (about 40 seconds). |

## Run the eval

From the repo root, you or your agent:

```bash
npm run skill-eval
```

It's a shortcut for one plain `claude plugin eval` line, which npm prints before it runs:

```bash
claude plugin eval . --scaffold --allow-tools Write --runs 1 --concurrency 2 --no-publish --trust-plugin
```

Every flag is there for a reason:

| Flag | Why |
| --- | --- |
| `--scaffold` | Runs each case's setup script (`setup.sh`). Without it, Claude writes the spec without the ticket. |
| `--allow-tools Write` | Lets Claude save the spec. Runs never ask for permission; tools you don't grant aren't there. |
| `--runs 1` | One run while you iterate. The default is 3; use it before you trust a change. |
| `--concurrency 2` | Runs two at once: the case runs once with your skills and once without any (the no-plugin baseline), so the report shows what your skills add (WITH, W/OUT and the difference). |
| `--no-publish` | Keeps the HTML report on your machine. |
| `--trust-plugin` | Answers "Trust this plugin directory?" for you, so your agent can run it too. Use it only on plugins you or your team wrote. |

To change a flag for one run, add it after `--`, for example `npm run skill-eval -- --runs 3`, or type the `claude plugin eval` line yourself.

A run takes about 2 minutes. Whether it passes is decided by the run with your skills; the run without them is there for comparison. It exits with an error whenever a case doesn't pass; that's expected before the skills know a requirement. Open the HTML report it prints (`evals/results/`) to see each grader's verdict. A judge sometimes flips on the same spec: if one requirement fails once after passing, run it again before you change the skill.

Each run starts in an empty workspace with only what `setup.sh` copies. Your skills come from `.claude/skills/` as they are when the run starts; nothing else from the repo is there.

## How we set it up

You don't need to build the eval today; it's here so you can see a whole one. This is how it was made, and how you'd start one for your own skill:

1. `claude plugin eval init --bare ENG-118` wrote a blank case: `evals/ENG-118/prompt.md` and `graders/criteria.md`, with TODOs. (`claude plugin eval init` without `--bare` interviews you instead: it proposes should-fire and should-not-fire prompts, designs graders, tries them and writes the cases. Use it for your own skills.)
2. We wrote the prompt, gave it `Write`, and added `case.yaml` and `setup.sh`, because every run starts in an empty folder.
3. We replaced the placeholder grader with `spec-length.md`, a regex grader for the length limit. Regex graders read the whole file the same way every time; for what a regex can't check, you'll write LLM graders.

For your own skills you'd go further: more cases, in different shapes, including prompts that should not fire the skill (like `evals-triggers/`), each run 3 times. Graders belong to a case; there are no shared graders, so a check you want on every case is copied into each.

## How it goes

The organization's requirements have changed. When the trainer says so, you unlock three new requirements, each written the way it would reach you at work: blind spots like the ones module 1's hidden tests showed you, now written down for you. You work test first, and your agent does the writing: it adds a grader for the situation to the eval, you review it and watch it fail, then it changes the skills until the grader passes. Your job is to steer and review. Wherever the requirement ends up (a line in `spec-writing`, a reference file in the skill's folder that the skill points to, or a skill of its own), keep it under `.claude/skills/`. To save time today it's fine to put all of them in `spec-writing`, even where you'd give a rule its own skill at work: the eval loads that folder, and nothing else from the repo, so a pointer to a doc elsewhere won't be there (a plugin you share with other teams wouldn't carry it either).

**You run `npm run unlock` yourself; your agent is blocked from it.** Run it with `!` in front in Claude Code's prompt, or in your own terminal. Use Claude Code in a terminal for this exercise, so `!` works.

**Before you start,** open [`evals/ENG-118/graders/spec-length.md`](../../evals/ENG-118/graders/spec-length.md) and run the eval once (`npm run skill-eval`), so you've seen it green. The graders you'll add judge meaning, not length, so they're LLM judges. One looks like this:

```markdown
---
type: llm
focus:
  source: file
  path: intent/ENG-118/spec.md
---

Judge only this one requirement of the spec: "<the requirement>".
PASS if the spec addresses it explicitly. FAIL if it doesn't. Ignore everything else about the spec.
```

The front matter points the judge at the spec; the body judges one requirement only and says what passes and what fails.

1. **Unlock the requirements.** When the trainer says so, run `npm run unlock module-2` yourself (your agent can't). It prints three requirements and saves them in `lab/module-2-spec-skill/requirements/`. Read them yourself before you hand any to your agent, and pick one to start with.
2. **Add a grader first.** Ask your agent to add a grader to the eval for it, for example: "Add a grader to the eval for the requirement in lab/module-2-spec-skill/requirements/1-consent.md." The agent adds it to `evals/ENG-118/graders/`, next to `spec-length.md`, which keeps checking that the agent's edits didn't make specs too long.
3. **Read the grader** and ask three questions: does it check what the situation actually needs? Would a spec that ignores it fail? Does a spec that explains why the requirement doesn't apply to its change still pass? It should, but an open question about whether it applies shouldn't.
4. **Run the eval and watch it fail:** `npm run skill-eval`.
5. **Change the skills until it passes,** for example: "Change the skills in .claude/skills/ so specs cover this requirement. Keep it short." Run it again. Look at what it changed and where (`git diff .claude/skills/`).
6. **Do the other two the same way,** one at a time or together. Your earlier graders keep running: they check that new edits didn't break what already passed.

If time allows, take one line out of the skills and rerun the eval: if nothing fails, the line isn't earning its place. Every line in a skill is read on every run.

**Stretch: add a case.** The eval has one ticket. Health data matters for subscriptions (ENG-131), not much for checkout, so on ENG-118 a spec can pass by saying it doesn't apply. Copy `evals/ENG-118/` to `evals/ENG-131/`, point the prompt, `setup.sh` and the graders' paths at ENG-131, and run the eval again. Does your health-data line hold up where it matters?

## While you wait

- Did you trust the grader your agent wrote? What would make you trust it more?
- Which of your clients' rules (pharma, banking, energy) belong in every spec, and which only in one team's?
- Is this requirement best as a line in a skill, a check in code, or a test? Why?
- How many lines did your skill grow, and who will maintain them in six months?
- If two teams wrote graders for the same rule, how would you know they agree?

## What to notice

- Where did each requirement end up (a line, a reference file, a skill of its own), and why? Compare with someone who chose differently.
- Would your graders fail a spec that ignored the requirement? Where could a weak grader have let a weak skill pass?
- Which of them could be a check or code instead of a line, such as a test that a deleted customer is never re-added?
