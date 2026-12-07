---
type: regex
target: { source: file, path: intent/{{TICKET}}/spec.md }
pattern: "[\\s\\S]{6001}"
match: not_contains
---
