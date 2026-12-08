# Intent: One intent in, a proven PR out, lights out (module 3, piece 4 of 4)

## Problem

The pieces exist or are being built separately: day 1's intent and spec skills, then implement, explore (`intent/m3-explore/`), assess (`intent/m3-assess/`) and prove (`intent/m3-prove/`). Run by hand, a person still sits between every stage deciding whether it passed and what comes next, so the agent's speed is lost to babysitting. There is no single run that takes a reviewed intent to a PR with proof and stops only when a human is truly needed.

## Proposed outcome

1. One Claude Code workflow in `.claude/workflows/`, started as a slash command from an intent a human has already reviewed (`intent/<ticket>/intent.md`), runs spec, implement, assess risk, verify (CI, scenarios, exploration) and write PR, in that order, with no human input mid-run.
2. Each stage has a gate checked in code, not by asking a model whether it passed. Where a command with an exit code can decide a gate, it does, and runs before any model judgment.
3. A stage gets at most two retries. On a third failure the run stops, leaves a report of what failed and why, and waits for a human to decide.
4. The risk tier decides verification depth (for example lighter on a Low branch).
5. A stopped run can be resumed from where it stopped after the human acts, without redoing passed stages.
6. A finished run leaves the branch and the PR Markdown; every retry is visible in the PR.

## Affected users and systems

- Attendees running the module 3 challenge on their module 1 tickets.
- Reviewers, who get the PR at the end.
- `.claude/workflows/`, `.claude/agents/`, `.claude/skills/`, the git hooks and `npm run ci`.

## Constraints

- The human's review of the intent is the go-ahead; the run does not write or rewrite the intent, and does not start from an unreviewed one.
- Adds no new judgment: it orders the stages, checks gates and stops. Judgment lives in the skills.
- The run cannot change `fakes/`, `trainer/`, `demo/`, its own workflow, or the guardrails it is judged by (hooks, CI, settings, gates); this is enforced by the harness, not left to the agent.
- Never skips the git hooks or the CI checks, and never merges.
- Platform limits verified on 2026-12-08: subagents take an agent type and a structured output schema; custom agents must exist when the session starts; tool calls can be blocked by path with a hook; runs can branch on structured output, count retries, and resume from a run id.
- Gate retries are counted per stage; "more than two" means the third failure stops the run.
- Runs offline like the rest of the lab, in the time a training exercise allows.

## Open questions

- Is a failed exploration a failed gate, or only evidence for the PR (the skill says exploration is not a gate)?
- How does the run know an intent was reviewed: a commit on main, a marker in the file, or simply that a human started it?
- What does the stop report contain, and where does the human find it?
- Does a High tier always stop for a human before the PR, or only change verification depth?
- Does the workflow open the PR, or stop at the Markdown?
- If an earlier stage is retried (for example implement after verify fails), do later stages' counters reset?
