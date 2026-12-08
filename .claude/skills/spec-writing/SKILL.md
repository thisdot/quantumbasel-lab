---
name: spec-writing
description: Use when writing or drafting a spec for a ticket or feature.
hooks:
  PostToolUse:
    - matcher: "Write|Edit"
      hooks:
        - type: command
          # CLAUDE_PLUGIN_ROOT is the repo root when this runs as a plugin (claude plugin eval)
          # and the skill's own folder when it runs as a project skill, so look in both.
          command: 'f=check-spec-length.mjs; for d in "$CLAUDE_PLUGIN_ROOT" "$CLAUDE_PLUGIN_ROOT/.claude/skills/spec-writing" "$CLAUDE_PROJECT_DIR/.claude/skills/spec-writing"; do [ -f "$d/$f" ] && exec node "$d/$f"; done; echo "spec-writing hook: $f not found" >&2; exit 1'
---

Read `intent/<ticket>/intent.md` if it exists, the ticket and the files it links. Name the constraints that apply, then write the requirements, the design and the acceptance criteria to `intent/<ticket>/spec.md`. Flag any concerns or open questions at the end.
