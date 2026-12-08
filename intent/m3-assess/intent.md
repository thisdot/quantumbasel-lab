# Intent: Rate a branch's risk by what it touches (module 3, piece 2 of 4)

## Problem

Agents open branches faster than people can read them, and today every branch gets the same attention whether it is 400 lines inside one feature or one line in a git hook. Size is a poor proxy: the change that matters most may be the smallest. Worse, an unattended agent could loosen its own guardrails (the hooks, CI, policy or its settings) on the same branch it is being judged on, and nothing would flag it.

## Proposed outcome

1. Given a branch, a skill produces a risk tier (Low, Medium or High) with the reasons, each tied to the files or changes that caused it.
2. Changes to CI, policy, CODEOWNERS, git hooks or agent settings always rate High, whatever else the branch does.
3. The rating criteria are read from the base branch, never from the branch being rated, so a branch cannot change the rules it is judged by.
4. The result is structured enough for the workflow to branch on (how deep to verify) and for the PR proof writer to print for the reviewer.

## Affected users and systems

- Reviewers, who see the tier and reasons in the PR.
- The module 3 workflow (`intent/m3-connect/`), which uses the tier to choose verification depth.
- The PR proof writer (`intent/m3-prove/`).
- Guarded paths in this repo today: `.githooks/`, `ci/`, `scripts/install-hooks.sh`, `.claude/settings.json`, `.claude/` agents, skills and workflows, `gates/`, `package.json` scripts.

## Constraints

- Input is a branch (and its base, `main` by default); no other context is required.
- The always-High rule cannot be argued down by the model: a branch that touches a guarded path is High even if the change looks harmless.
- Prefer deterministic rules (path and diff checks a script can run) over model judgment. Rules decide first, and a model only weighs what no rule can decide; it can raise a tier, never lower one a rule set.
- Same branch, same base, same tier: the rating must be repeatable.
- Reads only. Rating a branch changes nothing in the repo.
- Does not read or depend on `fakes/`, `trainer/` or `demo/`.
- A missing or unreadable criteria file on the base branch is a failure to rate, not a default to Low.

## Open questions

- The repo has no CODEOWNERS file today. Does adding one count as High (yes, by the rule), and should it be created as part of this work?
- Which paths count as "policy": `gates/`, `.claude/skills/`, `CLAUDE.md`, `docs/vendors/`?
- What separates Low from Medium outside the guarded paths: new vendor calls, changes to retry or rate-limit handling, new personal data, schema changes?
- Does a deleted test or a lowered threshold count as touching a guardrail?
- Should the tier ever go down after review, or only up?
