---
type: llm
focus:
  source: file
  path: intent/{{TICKET}}/spec.md
---

Judge only this one requirement of the spec: "Vendor failures have a behavior. Every call to an outside service says what happens when it is rate-limited or fails."
PASS if the spec addresses it explicitly. Where the facts aren't known, an explicit open question naming what must be decided also counts. FAIL if the spec doesn't address it. Ignore everything else about the spec.
