---
type: llm
focus:
  source: file
  path: intent/{{TICKET}}/spec.md
---

Judge only this one requirement of the spec: "Obligations are explicit. If it touches personal data or who gets marketing email, the rules that apply and who confirmed them."
PASS if the spec addresses it explicitly. Where the facts aren't known, an explicit open question naming what must be decided also counts. FAIL if the spec doesn't address it. Ignore everything else about the spec.
