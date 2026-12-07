---
type: llm
focus:
  source: file
  path: intent/{{TICKET}}/spec.md
---

Judge only this one requirement of the spec: "Done is checkable. Every behavior has an acceptance criterion a test or a person could check yes or no."
PASS if the spec addresses it explicitly. Where the facts aren't known, an explicit open question naming what must be decided also counts. FAIL if the spec doesn't address it. Ignore everything else about the spec.
