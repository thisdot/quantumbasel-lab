# Evals for the pr-proof skill

The eval for [`.claude/skills/pr-proof/`](../../../.claude/skills/pr-proof/SKILL.md), set up the module 2 way: one folder per case, each with `prompt.md`, `case.yaml`, a scaffold script and `graders/`. It lives here and not in the root `evals/`, so `npm run skill-eval` in module 2 stays the spec skill's eval only.

```bash
npm run pr-proof-eval
# = claude plugin eval . --eval-dir lab/module-3-agent-proof/evals-pr-proof --scaffold --allow-tools Bash Write --runs 1 --concurrency 4 --no-publish --trust-plugin
```

| Case | What it checks |
| --- | --- |
| `writes-pr` | The scaffold builds a small finished branch (`eng-900`, three criteria) with the proof writer and a Low risk file. Graders: the skill fired; the agent ran `npm run pr-proof`; the PR on disk is the script's output; AC1 is proven (its test names it); AC2 is proven, which happens only if the agent maps the test whose name has no id; AC3, which nothing implements, stays not proven; no code or test was written. |
| `trigger-ready-for-review` | A request for review proof, without the words "PR description", fires the skill. |
| `no-trigger-spec` | A spec edit doesn't fire it. |
| `no-trigger-code-question` | A question about the code doesn't fire it. |

All graders are deterministic (regex and tool-use checks): the script decides what is proven, so the eval checks that the agent used it, fed it the evidence it needed and didn't overrule it.

Use `--runs 3` before you trust a change. The default run also does a no-plugin baseline, so the report shows what the skill adds.
