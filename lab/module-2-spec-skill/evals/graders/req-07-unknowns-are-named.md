---
type: llm
focus:
  source: file
  path: intent/{{TICKET}}/spec.md
---

Judge only this one requirement of the spec: "Unknowns are named. Open questions and assumptions are listed."
PASS if the spec lists its open questions and assumptions, or states plainly that there are none. FAIL if it has neither. Ignore everything else about the spec.
