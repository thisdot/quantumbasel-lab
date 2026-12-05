#!/usr/bin/env bash
# Module 2 lecture demo, live: the test-first loop once, on one ticket.
#   bash demo/module-2-loop/run.sh           # live, about 6-8 minutes
#   bash demo/module-2-loop/run.sh --bake    # also save the run for replay.sh
#
# A situation arrives -> Claude writes a grader -> you review it -> the eval runs
# red -> Claude changes the spec skill -> the eval runs green. Two claude -p
# sessions and two eval runs on your subscription (no API key). Works in a
# throwaway git worktree under ~/qb-m2demo/<time>; nothing is pushed.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(git -C "$HERE" rev-parse --show-toplevel)"
BAKE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --bake) BAKE=1; shift ;;
    -h|--help) sed -n 2,9p "$0"; exit 0 ;;
    *) echo "Unknown option $1" >&2; exit 1 ;;
  esac
done
command -v claude >/dev/null || { echo "Claude Code (claude) isn't installed." >&2; exit 1; }
[ -z "${ANTHROPIC_API_KEY:-}" ] || { echo "Unset ANTHROPIC_API_KEY first: this runs on your subscription." >&2; exit 1; }
. "$HERE/lib/ui.sh"
pause() { if [ -t 0 ] && [ "$BAKE" -eq 0 ]; then printf '%s[enter]%s' "$D" "$R"; read -r _; fi; }

STAMP="$(date +%Y%m%d-%H%M%S)"
WT="$HOME/qb-m2demo/$STAMP"; BRANCH="m2demo/$STAMP"; LOG="$WT.log"
mkdir -p "$(dirname "$WT")" "$LOG"
git -C "$REPO" worktree add -q -b "$BRANCH" "$WT" HEAD
EVAL="lab/module-2-spec-skill/evals-demo"
secs() { echo $(( $(date +%s) - $1 )); }
agent() { # $1 stage name, $2 prompt file, $3 tools
  local prompt t0 rc
  prompt="$(SITUATION="$(cat "$HERE/situation.md")" node -e 'const fs=require("fs");process.stdout.write(fs.readFileSync(process.argv[1],"utf8").replaceAll("{{SITUATION}}",process.env.SITUATION))' "$2")"
  t0=$(date +%s); set +e
  (cd "$WT" && claude -p "$prompt" --permission-mode dontAsk --permission-prompts none \
      --allowedTools "$3" --output-format stream-json --verbose) | node "$HERE/lib/stamp.mjs" "$LOG/$1.jsonl"
  rc=${PIPESTATUS[0]}; set -e
  echo "$1 $(secs "$t0")" >> "$LOG/times"
  [ "$rc" -eq 0 ] || echo "${D}(the session exited $rc)${R}"
}
evals() { # $1 red|green
  local t0; t0=$(date +%s)
  (cd "$WT" && bash lab/module-2-spec-skill/run-evals.sh --eval-dir evals-demo) 2>&1 | tee "$LOG/eval-$1.txt" || true
  echo "eval-$1 $(secs "$t0")" >> "$LOG/times"
}

banner "1. A situation arrives" "not a rule, a story"
show_md "$HERE/situation.md"
pause

banner "2. Claude writes the grader first" "test first: no skill change yet"
agent 1-grader "$HERE/prompts/1-grader.md" "Read,Glob,Grep,Write,Edit,Bash(cp -R lab/module-2-spec-skill/*),Bash(mkdir *),Bash(ls*),Bash(rm $EVAL/*),Bash(rm -f $EVAL/*)"

banner "3. You review the grader" "does it check what the situation needs? would a weak spec fail?"
cat "$WT/$EVAL/ENG-131/graders/req-rollout.md" 2>/dev/null || echo "(no grader was written)"
pause

banner "4. Run it: red" "the starter skill doesn't know this yet"
evals red
pause

banner "5. Claude changes the skill" "until the grader passes"
agent 2-skill "$HERE/prompts/2-skill.md" "Read,Glob,Grep,Write,Edit"
git -C "$WT" add -N .claude >/dev/null 2>&1 || true
git -C "$WT" diff -- .claude | tee "$LOG/skill.diff"
pause

banner "6. Run it again: green" "same grader, changed skill"
evals green

printf '{"ranAt":"%s","claude":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(claude --version 2>/dev/null | head -1)" > "$LOG/run.json"
cp "$WT/$EVAL/ENG-131/graders/req-rollout.md" "$LOG/" 2>/dev/null || true
if [ "$BAKE" -eq 1 ]; then
  step "Saving this run for replay.sh ($HERE/baked)"
  rm -rf "$HERE/baked"; mkdir -p "$HERE/baked"
  cp "$LOG"/*.jsonl "$LOG"/eval-*.txt "$LOG/skill.diff" "$LOG/times" "$LOG/run.json" "$HERE/baked/"
  cp "$LOG/req-rollout.md" "$HERE/baked/" 2>/dev/null || true
fi
echo
echo "Times (s):"; sed 's/^/    /' "$LOG/times"
echo "Worktree: $WT"
echo "Clean up: git -C \"$REPO\" worktree remove --force \"$WT\" && git -C \"$REPO\" branch -D $BRANCH && rm -rf \"$LOG\""
