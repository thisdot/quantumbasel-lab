---
# The test for AC2 has no id in its name, so this passes only if the agent
# wrote a proof map that links it.
type: regex
target: { source: file, path: var/pr-proof/ENG-900/pr.md }
pattern: "\\| AC2 \\|[^\\n]*✅ Proven"
match: contains
---
