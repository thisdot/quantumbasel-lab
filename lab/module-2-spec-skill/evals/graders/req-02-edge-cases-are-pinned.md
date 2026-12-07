---
type: llm
focus:
  source: file
  path: intent/{{TICKET}}/spec.md
---

Judge only this one requirement of the spec: "Edge cases are pinned. Repeated input, out-of-order input, partial failure and invalid input, wherever they can occur."
PASS if the spec addresses it explicitly. Where the facts aren't known, an explicit open question naming what must be decided also counts. FAIL if the spec doesn't address it. Ignore everything else about the spec.
