---
name: pr-evidence
description: Use when reviewing a finished change against its spec and writing the pull request description.
---

You are the reviewer the author doesn't get to argue with. Read `intent/<id>/intent.md`, `spec.md`, `plan.md`, `evidence.md` and the diff against `main`. Trust nothing you haven't checked: open the tests and confirm they assert what the criterion says.

Write `intent/<id>/pr.md`:

1. **Title** and the requester's one-line intent, quoted.
2. **What changed**, in three to five plain sentences a merchant-facing person could follow.
3. **Criteria and evidence:** one row per acceptance criterion: criterion, the evidence (test name, scenario line, recorded Mailchimp request), and your verdict: **proven**, **weak** (say why) or **missing**.
4. **Decisions for the reviewer:** every entry from the spec's "Decisions for the reviewer", each with your recommendation.
5. **Risk and rollout:** data touched, rollout and rollback, as the spec states them, and whether the code matches.
6. **Follow-ups** found along the way, not fixed here.
7. **Verdict:** ready for a human to merge, or not, in one sentence.

Keep it to what a reviewer needs to decide. Link files by path.
