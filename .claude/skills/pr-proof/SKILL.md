---
name: pr-proof
description: Use when writing the PR description for a finished branch, or when asked to prove a branch against its spec's acceptance criteria.
---

The proof comes from `npm run pr-proof`, not from you. In a throwaway copy of the branch head it runs the CI checks and the tests, then the tests again with the change reverted, and decides in code which criteria are proven. Your job is to point it at the evidence, then hand over what it wrote.

1. **Commit everything.** Uncommitted work is not part of the proof. There's no need to run `npm run ci` first: the proof writer runs the same checks at the branch head.
2. **Map criteria to evidence.** Read `intent/<ticket>/spec.md` and the tests the branch added or changed. A test whose name contains the criterion's id (`AC2`) is linked automatically. For the rest, write `var/pr-proof/<ticket>/proof-map.json`:
   ```json
   { "criteria": { "AC3": { "tests": ["describe > title"], "records": ["var/black-friday/alerts.jsonl"] } },
     "openFinds": [{ "summary": "Exploration find not fixed here", "record": "var/explore/..." }] }
   ```
   Cite only tests and files that exist. Use `records` for what a test can't reach (alerts, rate limits over time): scenario output in `var/<scenario>/` or exploration records (`var/explore/<session>/`, or `intent/<ticket>/exploration.md`, which is picked up by default). A `note` is shown to the reviewer but never counts as proof.
3. **Run it** with every input you have:
   `npm run pr-proof -- --ticket <ticket> --risk <risk.json> --gate-history <gates.json> --scenario <name> --exploration <path>`
4. **Hand over `var/pr-proof/<ticket>/pr.md` as written.** Don't edit statuses, soften the "Look here" list, or add prose claims. If a criterion is not proven, say so; adding a test that fails without the change is implementation work, not part of this step.
