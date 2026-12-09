# Lights-out workflow

One reviewed intent in, a branch and a PR description with proof out, with no human mid-run. Built from `intent/m3-connect/intent.md`; it connects the module 3 pieces: spec, implement, assess (`docs/risk-assessment.md`), explore (`npm run explore`) and prove (`docs/pr-proof.md`).

```
/lights-out ENG-118
/lights-out ENG-118 base: module-3 budget: 45
```

It is a Claude Code workflow (`.claude/workflows/lights-out.js`). Headless (`claude -p`), the session ends its background workflow when its own turn sits idle for about 10 minutes, so ask it to wait for the run's result before it answers. Run it in a session started in this repo after the agents in `.claude/agents/` exist (custom agents load when the session starts), with `npm install` done so the git hooks are installed. Watch it with `/workflows`.

## What it does

| Stage | Who works | Gate (`npm run -s gate -- <check>`) |
| --- | --- | --- |
| Prepare | nobody | `intent/<ticket>/intent.md` is committed on the base (that is what "reviewed" means here); the tree is clean; switches to `lights-out/<ticket>` (created from the base, or reused) |
| Spec | `lights-out-spec` with the spec-writing skill | `spec.md` committed, under 8,000 characters, every acceptance criterion has its own id (`AC1`...) |
| Implement | `lights-out-builder` | a commit that changes code and tests, tree clean, git hooks installed (so the commit's pre-commit hook passed). No CI run here |
| Assess risk | rules first; `lights-out-assessor` with the risk-assessment skill only if files are undecided | the assessor, run from a checkout of the base, rates the branch with no judgment pending |
| Explore | `lights-out-explorer`, spec-blind, Medium and High only (20 or 40 steps) | none: exploration finds bugs, it is not a gate. Finds with failing tests go to the builder once, then the head is rated again (the tier can go up, never down); out-of-scope finds become open finds in the PR |
| Verify and prove | the proof writer; then `lights-out-prover` (proof map), then the builder | the one full check, by tier. Low: `npm run pr-proof --require-proof`, which runs the CI checks and the tests once at the branch head; they must pass and every criterion needs a proving test or record. "Load failure only" doesn't count: a test that fails without the change only because it imports a new module proves nothing about the behaviour. Medium and High: every scenario passes and the exploration record exists, too |

Every gate prints one line of JSON and exits 0 (pass), 1 (fail) or 2 (can't run). The workflow passes a stage only when the exit code is 0 and the JSON says `pass`. A small agent (`lights-out-gate`, Haiku, Bash only) runs each gate, because a workflow script can't run commands; its guard lets it run nothing but the gate command. The gate log (`var/lights-out/<ticket>/gate-log.jsonl`) and the per-stage summary the PR reads (`gates.json`) are written by the gate script, not by any model. A stage that a later stage ran again (implement, after fixing finds) and that passed each time isn't a retry; only failed gates count toward the two tries.

## Stops, problems and time

- **Tries:** each stage gets two tries, counted for the whole run (an implement rerun from a later stage counts too). The second failure stops the run. A failed precheck (the gate run before any work, to skip work already done) isn't counted.
- **Stop report:** `var/lights-out/<ticket>/needs-human.md` lists each failed attempt, the problems agents reported, and the gates so far. The run's own result says the same.
- **Problems:** every agent returns `problems`: a file that should exist but doesn't, a hook that blocked something it believed was in scope, a tool that failed or returned nothing. They go into the stop report and the final summary, so an environment problem isn't mistaken for a bad build.
- **Time:** the budget is 30 minutes unless you pass `budgetMinutes`. Each gate reports the minutes since prepare, and each agent's prompt says how much of the budget is used. The budget paces the agents; it doesn't stop the run.
- **Resume:** fix the cause, then in the same session ask Claude to relaunch the run with a note (`note: ...`). Saved results are reused up to the stop; the stopped stage gets two more tries, and only those see your note. A run stopped at prepare had nothing to save: start it again.

## What the run can't do

- Change `fakes/`, `trainer/`, `demo/`, the reviewed intent, `.claude/` (the workflow, its agents and hooks), `.githooks/`, `ci/`, `gates/`, `scripts/`, `lab/`, `package.json`, the test or type-check config, or `CLAUDE.md`. The agents' PreToolUse guard (`.claude/hooks/lights-out-guard.mjs`) blocks these writes; instructions alone are only hints. The guard's shell check is a heuristic, so every gate also checks the branch's diff and the working tree against the same list (`GUARDED` in `scripts/lights-out/gate.ts`).
- Skip git hooks, switch branches, push, merge, open a PR or add dependencies (also blocked by the guard). The run ends with the branch and `var/pr-proof/<ticket>/pr.md`; a human opens and merges the PR.
- Read the spec while exploring: the explorer starts from the intent, the ticket and the docs.

## Decisions on the intent's open questions

- **Failed exploration:** evidence, not a gate. Finds go to the builder once; what stays open is listed in the PR.
- **Reviewed intent:** the intent is committed on the base branch, and a human started the run. The run never writes or changes it.
- **Stop report:** `var/lights-out/<ticket>/needs-human.md` and the run's result in the session.
- **High tier:** changes verification depth (more exploration steps, scenarios), and the PR shows it under "Look here". It doesn't stop the run; the human reviews every PR anyway.
- **PR:** the run stops at the Markdown.
- **Counters:** never reset within a run.

## Tests

- `test/lights-out-gate.test.ts`: every gate in throwaway git repos, with the expensive commands faked.
- `test/lights-out-guard.test.ts`: the guard hook as Claude Code runs it (JSON on stdin, exit 2 blocks).
- `test/lights-out-workflow.test.ts`: the workflow script with `agent()` faked: order, deterministic gates first, retries and stop, resume with a note, problems and time.
