# Intent: Write PRs that point the reviewer at proof (module 3, piece 3 of 4)

## Problem

Review is the bottleneck. A PR description today says what changed, so the reviewer has to read the diff and rerun things to believe it. The evidence that would settle it (tests, recorded Mailchimp calls, logs and alerts in `var/`, scenario and exploration results) exists after a run, but nobody gathers it against the spec's acceptance criteria, and nothing tells the reviewer where the unusual or risky part is.

## Proposed outcome

1. From a ticket's spec and a finished branch, produce the PR description in Markdown.
2. Every acceptance criterion in the spec maps to its proof, or is marked plainly as unproven.
3. A test counts as proof only if it fails when the change is reverted; the PR says that was checked.
4. The PR states the branch's risk tier and its reasons.
5. A "look here" section names anything unusual: a gate that needed retries, a skipped or failed check, a touched config or guarded file, a criterion without proof.
6. A reviewer can decide from the PR alone, without rerunning anything.

## Affected users and systems

- Reviewers of agent-built PRs.
- The module 3 workflow (`intent/m3-connect/`), whose last stage this is.
- Inputs it reads: `intent/<ticket>/spec.md`, the branch diff, `ci/last-run.json`, `var/<scenario>/` records, exploration records (`intent/m3-explore/`), the risk assessment (`intent/m3-assess/`), and the workflow's gate history.

## Constraints

- Cites evidence; never invents it. Every claim of proof links to a file, test name or record that exists on the branch or in the run's output.
- Prefer executable proof (test runs, the revert check, CI results, recorded calls) over prose. A model's summary is never the only proof of a criterion.
- Missing proof is shown, not hidden or reworded as success.
- Writes Markdown only. Opening the PR is a separate step.
- Checking that a test fails without the change must not leave the branch altered.
- Short enough to read in a couple of minutes: one row per criterion, not a narrative.
- Does not read or depend on `fakes/`, `trainer/` or `demo/`.

## Open questions

- How is "fails when reverted" checked for a criterion whose code is spread across several commits?
- Which evidence counts for criteria a test can't reach (alerts, rate-limit behavior over time): scenario records, exploration records, or both?
- Where is the Markdown written: next to the intent (`intent/<ticket>/pr.md`) or in the run's output folder?
- Should exploration finds that were not fixed appear in the PR, and where?
