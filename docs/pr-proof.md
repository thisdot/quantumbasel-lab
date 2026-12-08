# PR proof writer

Writes a PR description that points the reviewer at proof for each acceptance criterion. Built from `intent/m3-prove/intent.md`; the last stage of the module 3 workflow (`intent/m3-connect/`). The `pr-proof` skill (`.claude/skills/pr-proof/`) drives it.

```
npm run pr-proof -- --ticket ENG-118
npm run pr-proof -- --ticket ENG-118 --risk var/assess/eng-118/risk.json \
  --gate-history var/workflow/ENG-118/gates.json --scenario black-friday \
  --exploration var/explore/ENG-118 --require-proof
```

It writes `var/pr-proof/<ticket>/pr.md` (the PR body) and `evidence.json` (everything it found) and changes nothing else. Opening the PR is a separate step.

## How a criterion counts as proven

1. **Criteria** come from the spec's acceptance section, whatever its format (numbered or bulleted list, or a table). Ids the spec gives (`AC3`, `3.`) are kept; others are numbered by position.
2. **Tests are linked** when their name contains the criterion's id (only tests in files the branch added or changed, and only for ids the spec itself gives once; dotted ids like `AC1.2` and checkboxes are understood), or when the proof map (`var/pr-proof/<ticket>/proof-map.json`, written by the agent) names them. The map is a claim: a test or record it names that doesn't exist is listed under "Look here".
3. **The revert check:** in a throwaway copy of the branch head (checked out through a temp index with `git read-tree` and `git checkout-index` into a temp folder, so nothing is written inside the repo or `.git`, and `export-ignore` can't hide files), the suite runs at the branch head, then every non-test file the branch changed since the merge base is put back to its base version (added files removed) and the suite runs again. A criterion is **Proven** only if every linked test passes at head and at least one fails an assertion here. If its tests only "fail" because their file no longer loads (a new module was removed), it is **Load failure only**: that shows the file needs the new code, not that the behaviour does. The branch's HEAD and `git status` are compared before and after, and the PR says whether they matched.
4. **Record only:** no proving test, but a cited scenario or exploration record exists. Records are read only from the repo's `var/` and `intent/`; anything else is refused. Shown in amber and listed under "Look here".
5. Everything else is **not proven**: no evidence, a note only (notes are shown, never counted), a test that fails at head, or a test that still passes with the change reverted.

**Base:** `--base main` compares with the more recent of `main` and `origin/main` when one is behind the other, so a stale local branch can't pull other people's merged work into the change.

## Look here

Lists anything a reviewer should not miss: missing or High risk tier, a pending model judgment, a risk result for another commit, failed CI at the branch head, gates that needed retries or did not pass, failing or skipped tests, files that fail to load, guarded or config files touched (`.githooks/`, `ci/`, `.claude/`, `gates/`, `package.json`, `CLAUDE.md`, ...), added `.skip`/`.only`, removed tests, uncommitted changes, criteria without proof, cited evidence that doesn't exist, and exploration finds left open.

## Inputs

| Input | Flag | Shape |
| --- | --- | --- |
| Spec | `--ticket` or `--spec` | `intent/<ticket>/spec.md` |
| Risk | `--risk` (default `var/assess/<branch>/risk.json`, then `var/assess/<ticket>/risk.json`) | `npm run assess` output (schema version 1); any JSON with `tier` and `reasons` also works. `status: "error"` or no valid tier is shown as unrated, never as Low |
| Gate history | `--gate-history` | A list (or `{ "stages": [...] }`) of `{ "stage", "attempts" or "retries", "status", "reason" }` |
| CI | always | Run by the writer, not read from a file: the branch's `ci/run.sh` in the copy of the branch head with its test step skipped (`CI_SKIP=test`), plus the head test run as the `test` step. A head without `ci/run.sh` is listed under "Look here" |
| Scenarios | `--scenario <name>` | `var/<name>/` (line counts, 4xx/5xx counts in `.jsonl` files) |
| Exploration | `--exploration <path>` (default `intent/<ticket>/exploration.md` if it exists) | `npm run explore` records: `var/explore/<session>/` or the copy next to the intent |
| Proof map | `--map` | `{ "criteria": { "AC3": { "tests": [...], "records": [...], "note": "..." } }, "openFinds": [{ "summary", "record" }] }` |

Exit codes: 0 written; 1 written, but `--require-proof` was given and a criterion has neither a proving test nor a record; 2 could not run.

## Tests and evals

- Unit tests: `test/pr-proof.test.ts` (criteria, inputs, decisions, rendering, the revert check on a real git repo) and `test/pr-proof-cli.test.ts` (flags, the command end to end, vitest runs). Every file in `scripts/pr-proof/` is covered.
- The skill's eval: `npm run pr-proof-eval`, cases in `lab/module-3-agent-proof/evals-pr-proof/` (see its README).

## Decisions on the intent's open questions

- **Change spread over several commits:** the whole branch is reverted at once (merge base to head), so commit count doesn't matter.
- **Criteria a test can't reach:** scenario and exploration records both count, as "Record only", visibly weaker than a test.
- **Where the Markdown goes:** the run's output folder (`var/pr-proof/<ticket>/`), not the branch, so writing the proof doesn't change the commit it proves.
- **Unfixed exploration finds:** listed in their own section and counted under "Look here".
