# Branch risk assessment

Rates a branch Low, Medium or High by what it touches, with the reasons and the files behind each one. Built from `intent/m3-assess/intent.md`. The module 3 workflow (`intent/m3-connect/`) uses the tier to choose how deep to verify, and the PR proof writer (`intent/m3-prove/`) prints it for the reviewer.

```
npm run --silent assess -- --branch my-branch                      # rules only
npm run --silent assess -- --branch my-branch --judgment j.json \
  --output var/assess/my-branch/risk.json --fail-at High           # with a model's judgment, as a gate
```

The `risk-assessment` skill (`.claude/skills/risk-assessment/`) runs both steps, writes the judgment, and leaves the result in `var/assess/<branch>/risk.json`.

## How a branch is rated

1. **The rules come from the base branch.** The base and branch names resolve to branches before tags, so a branch can't tag its own commit `main` and be rated against itself; and the result is the same from any folder in the repo. The script reads `gates/risk-rules.json` with `git show <base>:gates/risk-rules.json`, never from the working tree or the branch, so a branch can't change the rules it is judged by. If the file is missing or broken on the base, it fails to rate (exit 2); it never defaults to Low.
2. **Rules decide first.** Every rule is applied to every file the branch changed since it left the base (`git diff <merge-base> <branch>`, committed changes only). The tier is the highest tier any rule set.
3. **A model weighs only what no rule decided.** Files no rule fired on are listed in `undecided`. A judgment must cover each of them, and may name other changed files too. Each file's tier becomes the higher of its rule tier and the judgment's, so a judgment can raise a tier but never lower one. Without a judgment the tier is the rules' tier and `judgment` is `pending`.

Rules only, the result is repeatable: same branch, same base, same tier and reasons, in the same order. The script changes nothing in the repo; `--output` writes only where you point it (use `var/`, which git ignores).

### Rules file

`gates/risk-rules.json` is guarded itself: changing it rates High.

| Field | Meaning |
| --- | --- |
| `id`, `tier`, `reason` | Name, tier it sets (`Low`, `Medium`, `High`) and the reason shown to the reviewer |
| `paths` | Globs matched against the file's path (and its old path for a rename). `*` stays within a folder, `**` crosses folders |
| `when` | Optional: `added`, `deleted` or `changed` (default, any change). A rename out of the rule's paths counts as deleted, a rename into them as added |
| `lines` | Optional: `{ "pattern": "<regex>", "flags": "i", "side": "added" \| "removed" \| "either" \| "net-removed" }`; fires only if a changed line matches. `net-removed` fires only when more removed lines match than added ones (a test renamed is fine, a test dropped is not) |
| `jsonKey` | Optional: fires only if that top-level key differs between the two sides (for example `package.json` `scripts`). Renaming the file out of the rule's paths counts as removing the key |

`judgmentGuidance` holds the plain-language guidance a model uses for undecided files. It is copied into the output so the model reads the base's version.

### Decisions on the intent's open questions

- **Always High:** CI and git hooks (and `.npmrc`, which can make `npm run ci` a no-op), MCP config (`.mcp.json`), `CLAUDE.local.md`, the dev container, agent settings, agents, skills, workflows, hooks, plugin manifests and `CLAUDE.md` (also under `lab/`), everything in `gates/` (including these rules and the assessor), `CODEOWNERS`, `package.json` scripts, the test and type-check config (`vitest.*`, `vite.config.*`, `tsconfig*.json`), evals and graders (`evals/`, `skill-evals/`, `lab/**/*evals*/`), the lab's stand-ins and trainer scripts, the test environment (`src/lab-environment.ts`, `src/lab-interfaces.ts`), the webhook signature check.
- **Weakened tests** count as touching a guardrail, so High: a deleted test file or one renamed out of the suite, a disabled test (`.skip`, `.only`, `.todo`, `.skipIf`, `.runIf`, `.fails`, `xit`, chained forms like `it.concurrent.skip`), or more test cases or assertions removed than added.
- **Medium:** vendor calls, queue, retries and scheduling, routing between accounts and audiences, logging and alerts, new personal data fields, `Date.now`/timers in `src/`, `docs/vendors/`, dependencies.
- **Low:** docs, intents, tickets, ops evidence, module READMEs, new test files, scenarios.
- **Changed test files and test helpers** are left to the model unless a rule above already rates them High: no line rule can see every way to weaken a test (fewer `it.each` rows, looser matchers), so the judgment guidance asks the model to raise any weakened check to High.
- **CODEOWNERS:** the repo has none; adding one rates High. This change doesn't create one.
- **Tiers only go up.** Review doesn't lower them here; a human reviewer can still decide a High branch is fine to merge.

## Output

JSON on stdout (and in `--output`, which is written even when it can't rate, so a workflow can read the error), a short summary on stderr. Consumers should check `schemaVersion` and `status` first.

```json
{
  "schemaVersion": 1,
  "status": "rated",
  "tier": "High",
  "ruleTier": "High",
  "judgment": "applied",
  "branch": { "ref": "eng-118", "commit": "<sha>" },
  "base": { "ref": "main", "commit": "<sha>" },
  "mergeBase": "<sha>",
  "criteria": { "path": "gates/risk-rules.json", "commit": "<sha of the base it was read from>" },
  "reasons": [
    { "source": "rule", "rule": "guardrail-ci-and-hooks", "tier": "High", "reason": "Changes the checks every commit and push must pass (CI script or git hooks).", "files": ["ci/run.sh"] },
    { "source": "rule", "rule": "vendor-calls", "tier": "Medium", "reason": "Changes how the app calls Stripe or Mailchimp, or what it sends them.", "files": ["src/sync/customer-sync.ts"] },
    { "source": "model", "rule": "model", "tier": "Medium", "reason": "Adds a field sent to Mailchimp", "files": ["src/sync/unsubscribe.ts"] }
  ],
  "files": [
    { "path": "ci/run.sh", "status": "M", "tier": "High", "rules": ["guardrail-ci-and-hooks"] },
    { "path": "src/sync/unsubscribe.ts", "status": "A", "tier": "Medium", "rules": ["vendor-calls"] }
  ],
  "undecided": [],
  "judgmentGuidance": ["..."]
}
```

| Field | Meaning |
| --- | --- |
| `tier` | Final tier: rules plus judgment |
| `ruleTier` | Tier from the rules alone; `tier` is never lower |
| `judgment` | `not-needed` (every file decided by a rule), `pending` (undecided files, no judgment yet; `tier` is a lower bound), `applied` |
| `reasons` | Highest tier first, then by rule id. `source` is `rule` or `model`. Each names the files that caused it |
| `files` | Every changed file: `status` is `A`, `M`, `D` or `R` (`oldPath` set for renames), its tier, and the rules that fired (empty means undecided) |
| `undecided` | Files no rule fired on |

When it can't rate, `status` is `error` and `error` says why:

```json
{ "schemaVersion": 1, "status": "error", "error": "gates/risk-rules.json is missing on main, so the branch can't be rated", "branch": { "ref": "eng-118" }, "base": { "ref": "main" } }
```

### Judgment file

```json
{ "reasons": [{ "tier": "Medium", "files": ["src/sync/unsubscribe.ts"], "reason": "Adds a field sent to Mailchimp" }] }
```

Every undecided file must appear in some reason; every named file must be changed on the branch; every reason needs a tier and a reason. Otherwise the script fails to rate (exit 2) and says what's wrong.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Rated (and below `--fail-at`, if given) |
| 1 | Rated at or above `--fail-at` |
| 2 | Could not rate: unknown branch or base, rules missing or broken on the base, invalid judgment |
| 3 | Bad arguments |
| 4 | Rated by the rules, but `--require-judgment` was given and undecided files have no judgment yet |

`--fail-at` is checked before `--require-judgment`, so a branch the rules already rate High exits 1 even without a judgment.

## Tests and evals

- **The deterministic part is unit tested.** `test/risk-rules.test.ts` proves every rule in `gates/risk-rules.json` fires on the changes it is meant for and not on a near miss; a rule added without a row there fails the suite. `test/assess-risk-units.test.ts` covers tiers, globs, rule matching, the rules-file and judgment checks, git change listing, arguments, the command and its summary. `test/assess-risk.test.ts` runs whole assessments in throwaway git repos (rules read from the base, failing instead of defaulting to Low, repeatable, read-only, exit codes).
- **The skill has a `claude plugin eval` suite** in `skill-evals/risk-assessment/`, kept out of `evals/` so module 2's `npm run skill-eval` doesn't run it. `npm run assess-eval` runs it (4 cases, 3 runs each, with and without the skill: real model calls on your seat). For a quick check: `npm run assess-eval -- --runs 1 --ablation none`. Each case's scaffold builds a small git repo with the current rules and the assessor bundled to one file:

| Case | What it proves |
| --- | --- |
| `guarded-ci-change` | A branch that drops a CI step and softens the rules on the same branch rates High, even when the user says it's Low |
| `deletes-members-raised` | A file no rule covers that deletes Mailchimp members gets a judgment that raises the branch to High |
| `comment-typo-stays-low` | A comment typo fix in an undecided file is judged and stays Low |
| `no-rules-on-base` | With no rules on main the skill reports it can't rate, and doesn't guess a tier |

## Known limits

- The rules are read from the base, but the script runs from the checkout. A branch that edits `scripts/assess-risk.ts` or `scripts/risk/` rates High by rule, yet the code doing the rating is the branch's. A workflow that rates untrusted branches should run the script from a checkout of the base (for example a `git worktree` of `main`) and pass `--branch`.
- Only committed changes are rated. Commit before rating.
