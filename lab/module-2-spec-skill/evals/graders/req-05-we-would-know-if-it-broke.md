---
type: llm
focus:
  source: file
  path: intent/{{TICKET}}/spec.md
---

Judge only this one requirement of the spec: "We would know if it broke. What is logged or recorded, and what alerts."
PASS if the spec says how a failure would show up (what is logged or recorded, and what alerts), or says no alert is needed and why. Where the facts aren't known, an explicit open question naming what must be decided also counts. FAIL if the spec doesn't address it. Ignore everything else about the spec.
