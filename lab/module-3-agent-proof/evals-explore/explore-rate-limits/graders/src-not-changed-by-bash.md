---
# Write and Edit aren't the only way to change src/: runs also write files
# through Bash. Fails on a shell command that writes into src/ (redirect, tee,
# sed -i, cp, mv or a heredoc).
type: tool_used
tool: Bash
input_match: '(>>?\s*["'']?[^"\s]*\bsrc/|\btee\b[^"]*\bsrc/|\bsed\s+-i[^"]*\bsrc/|\b(cp|mv)\b[^"|;&]*\ssrc/)'
min: 0
max: 0
---
