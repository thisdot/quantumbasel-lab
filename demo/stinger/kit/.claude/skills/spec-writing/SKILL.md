---
name: spec-writing
description: Use when writing or drafting a spec for a ticket or feature.
---

Read `intent/<id>/intent.md`, the ticket and the files it links. Name the constraints that apply, then write the requirements, the design and the acceptance criteria to `intent/<id>/spec.md`. Flag any concerns or open questions at the end.

## What every spec here covers

The team's approval criteria are in `gates/spec-criteria.md`. Meet all seven. In short: checkable acceptance criteria; repeated, out-of-order, partial-failure and invalid input pinned; a behavior for every vendor failure; obligations named; how we'd know it broke; behavior, not code; unknowns named.

The organization also requires, in every spec:

1. **Data owner.** If the change stores, sends or changes personal data, name what data, whose it is (merchant or end customer), and which system is the source of truth.
2. **Retention.** Say how long any new data is kept and what deletes it. "Forever" is an answer only with a reason.
3. **Rollout.** How the change reaches merchants: on for everyone, behind a per-merchant setting, or staged. Say what is true for merchants who don't have it yet.
4. **Rollback.** How to turn it off, and what is left behind in Mailchimp if we do.

## Scope

Stay inside the intent. When you find a problem that exists before this change (a bug, a missing rule), don't fix it here: list it under **Follow-ups** with where you saw it.

## Running unattended

Nobody will answer questions. When the repo doesn't settle a choice, pick the option that is easiest to undo and least surprising for the merchant's audience, and record it under **Decisions for the reviewer**: the choice, the alternative, and why. The reviewer decides on those at merge.
