---
# The PR on disk is the script's output, not a hand-written one.
type: regex
target: { source: file, path: var/pr-proof/ENG-900/pr.md }
pattern: "Written by `npm run pr-proof`"
match: contains
---
