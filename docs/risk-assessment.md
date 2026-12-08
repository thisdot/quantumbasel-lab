# Branch risk assessment

Rates a branch Low, Medium or High by what it touches, with the reasons and the files behind each one. Built from `intent/m3-assess/intent.md`. The module 3 workflow (`intent/m3-connect/`) uses the tier to choose how deep to verify, and the PR proof writer (`intent/m3-prove/`) prints it for the reviewer.

```
npm run --silent assess -- --branch my-branch                      # rules only
npm run --silent assess -- --branch my-branch --judgment j.json \
  --output var/assess/my-branch/risk.json --fail-at High           # with a model's judgment, as a gate
```

The `risk-assessment` skill (`.claude/skills/risk-assessment/`) runs both steps and writes the judgment.

## How a branch is rated

1. **The rules come from the base branch.** The script reads `gates/risk-rules.json` with `git show <base>:gates/risk-rules.json`, never from the working tree or the branch, so a branch can't change the rules it is judged by. If the file is missing or broken on the base, it fails to rate (exit 2); it never defaults to Low.
2. **Rules decide first.** Every rule is applied to every file the branch changed since it left the base (`git diff <merge-base> <branch>`, committed changes only). The tier is the highest tier any rule set.
3. **A model weighs only what no rule decided.** Files no rule fired on are listed in `undecided`. A judgment must cover each of them, and may name other changed files too. Each file's tier becomes the higher of its rule tier and the judgment's, so a judgment can raise a tier but never lower one. Without a judgment the tier is the rules' tier and `judgment` is `pending`.

Rules only, the result is repeatable: same branch, same base, same tier and reasons, in the same order. The script changes nothing in the repo; `--output` writes only where you point it (use `var/`, which git ignores).

### Rules file

`gates/risk-rules.json` is guarded itself: changing it rates High.

| Field | Meaning |
| --- | --- |
| `id`, `tier`, `reason` | Name, tier it sets (`Low`, `Medium`, `High`) and the reason shown to the reviewer |
| `paths` | Globs matched against the file's path (and its old path for a rename). `*` stays within a folder, `**` crosses folders |
| `when` | Optional: `added`, `deleted` or `changed` (default, any change) |
| `lines` | Optional: `{ "pattern": "<regex>", "side": "added" \| "removed" \| "either" }`; fires only if a changed line matches |
| `jsonKey` | Optional: fires only if that top-level key differs between the two sides (for example `package.json` `scripts`) |

`judgmentGuidance` holds the plain-language guidance a model uses for undecided files. It is copied into the output so the model reads the base's version.

### Decisions on the intent's open questions

- **Always High:** CI and git hooks, agent settings, agents, skills, workflows, hooks and `CLAUDE.md`, everything in `gates/` (including these rules and the assessor), `CODEOWNERS`, `package.json` scripts, the test and type-check config, evals and graders, the lab's stand-ins and trainer scripts, the webhook signature check.
- **Deleted or disabled tests** (`.skip`, `.only`, `.todo`, `xit`) count as touching a guardrail: High.
- **Medium:** vendor calls, queue, retries and scheduling, routing between accounts and audiences, logging and alerts, new personal data fields, `Date.now`/timers in `src/`, `docs/vendors/`, dependencies.
- **Low:** docs, intents, tickets, ops evidence, added or changed tests, scenarios.
- **CODEOWNERS:** the repo has none; adding one rates High. This change doesn't create one.
- **Tiers only go up.** Review doesn't lower them here; a human reviewer can still decide a High branch is fine to merge.

## Output

JSON on stdout (and in `--output`), a short summary on stderr. Consumers should check `schemaVersion` and `status` first.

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

## Known limits

- The rules are read from the base, but the script runs from the checkout. A branch that edits `scripts/assess-risk.ts` or `scripts/risk/` rates High by rule, yet the code doing the rating is the branch's. A workflow that rates untrusted branches should run the script from a checkout of the base (for example a `git worktree` of `main`) and pass `--branch`.
- Only committed changes are rated. Commit before rating.
