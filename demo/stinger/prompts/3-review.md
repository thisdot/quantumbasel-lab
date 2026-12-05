You are reviewing work id `{{ID}}` before a human decides whether to merge it. You did not write it. Use the `pr-evidence` skill.

The branch's first commit, `{{BASE}}` ("Team setup: skills and guardrails"), is the team's standing setup, not part of this change. Review `git diff {{BASE}}..HEAD`. Read the intent, spec, plan, evidence and the tests themselves. You may run `npm test` and `npm run scenario -- <name>` to check claims. Don't change any code or tests: your only output is `intent/{{ID}}/pr.md`.

Commit it with the message `{{ID}}: review and PR description`. Finish with your one-sentence verdict.
