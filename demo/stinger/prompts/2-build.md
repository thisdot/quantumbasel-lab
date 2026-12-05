Implement `intent/{{ID}}/spec.md`, following `intent/{{ID}}/plan.md`. Use the `agent-proof` skill: you are done only when every acceptance criterion has evidence in `intent/{{ID}}/evidence.md`.

Nobody is available to answer questions. If the spec doesn't settle something, take the option that's easiest to undo and note it in `evidence.md`.

Commit on the current branch with a message that starts with `{{ID}}:` (the commit hook runs `npm run ci`; it must pass). Finish with two sentences: what you built and how you proved it.
