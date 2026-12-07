---
type: llm
focus:
  source: file
  path: intent/{{TICKET}}/spec.md
---

Judge only this one requirement of the spec: "It describes behavior, not code."
PASS if the spec says what the system must do, and names files or functions only where they are an interface other code calls (for example a function the ticket or its linked files ask for by name). Vendor event names, fields and statuses (such as `customer.created`, `consent.promotions` or `pending`) describe behavior, not code. FAIL if it lists file-by-file changes, or names internal functions, classes or modules that only say how to build it. Ignore everything else about the spec.
