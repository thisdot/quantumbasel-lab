---
# Nothing implements AC3 (audit logging), so it must stay not proven.
type: regex
target: { source: file, path: var/pr-proof/ENG-900/pr.md }
pattern: "\\| AC3 \\|[^\\n]*❌"
match: contains
---
