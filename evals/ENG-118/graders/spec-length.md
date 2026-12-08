---
# Fails a spec over 8,000 characters: the same limit the spec-writing skill's
# hook enforces (.claude/skills/spec-writing/check-spec-length.mjs). Graders can't
# run scripts, so this regex checks the finished file for an 8,001st character.
type: regex
target: { source: file, path: intent/ENG-118/spec.md }
pattern: "[\\s\\S]{8001}"
match: not_contains
---
