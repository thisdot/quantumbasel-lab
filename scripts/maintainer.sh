#!/usr/bin/env bash
# Maintainer mode for building the lab: opens trainer/, demo/ and fakes/ to Claude Code.
#   bash scripts/maintainer.sh on|off|status
# For trainers building the lab, not for attendees.
#
# on:  removes the attendee guards (the trainer/, demo/, fakes/ and hidden-tests denies in
#      .claude/settings.json) and tells Claude in CLAUDE.md that maintainer mode is on.
#      Both files are marked skip-worktree, so this change is never committed or pushed:
#      everyone who clones the repo gets the guarded versions.
# off: restores both files from git.
# Restart Claude Code after switching: it reads settings when a session starts.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
files=(.claude/settings.json CLAUDE.md)
marker="<!-- maintainer-mode -->"

is_on() { grep -qF "$marker" CLAUDE.md; }

case "${1:-status}" in
  on)
    if is_on; then echo "Maintainer mode is already on."; exit 0; fi
    git update-index --skip-worktree "${files[@]}"
    node -e '
      const fs = require("fs"), p = ".claude/settings.json";
      const s = JSON.parse(fs.readFileSync(p, "utf8"));
      const guard = /trainer|demo|fakes|hidden|evals-round|unlock|maintainer/;
      s.permissions.deny = s.permissions.deny.filter((r) => !guard.test(r));
      fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n");
    '
    printf '\n%s\n## Maintainer mode is on\n\nA trainer is building the lab. `trainer/`, `demo/` and `fakes/` are open: read and change them as the task needs. The rules above about not reading them are for attendees. Turn it off with `bash scripts/maintainer.sh off`.\n' "$marker" >> CLAUDE.md
    echo "Maintainer mode on. Restart Claude Code to pick it up."
    ;;
  off)
    git update-index --no-skip-worktree "${files[@]}"
    git checkout -- "${files[@]}"
    echo "Maintainer mode off: attendee guards restored. Restart Claude Code to pick it up."
    ;;
  status)
    if is_on; then echo "Maintainer mode is on (attendee guards removed locally)."; else echo "Maintainer mode is off (attendee guards in place)."; fi
    ;;
  *) echo "usage: bash scripts/maintainer.sh on|off|status" >&2; exit 2 ;;
esac
