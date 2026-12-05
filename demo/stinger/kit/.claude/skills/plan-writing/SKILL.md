---
name: plan-writing
description: Use when turning an approved spec into an implementation plan for this codebase.
---

Read `intent/<id>/spec.md` and the code it touches, then write `intent/<id>/plan.md`:

- The files to change, in order, and why each one.
- For every acceptance criterion in the spec: its id, and the test that will prove it (file and test name). Every criterion gets at least one test. A criterion a test can't check gets a named manual check instead, with the reason.
- What stays untouched, especially anything listed as a follow-up.

Keep it short. The spec says what; the plan says how, against this code.
