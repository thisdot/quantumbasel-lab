---
name: spec-writing
description: Use when writing or drafting a spec for a ticket or feature.
hooks:
  PostToolUse:
    - matcher: "Write|Edit"
      hooks:
        - type: command
          command: 'node "${CLAUDE_PLUGIN_ROOT:-$CLAUDE_PROJECT_DIR}/.claude/skills/spec-writing/check-spec-length.mjs"'
---

Read `intent/<ticket>/intent.md` if it exists, the ticket and the files it links. Name the constraints that apply, then write the requirements, the design and the acceptance criteria to `intent/<ticket>/spec.md`. Flag any concerns or open questions at the end.
