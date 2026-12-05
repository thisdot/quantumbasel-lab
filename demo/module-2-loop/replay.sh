#!/usr/bin/env bash
# Module 2 lecture demo, from a run recorded earlier (run.sh --bake). No model
# calls, no network: safe on stage. About 2-3 minutes plus talk.
#   bash demo/module-2-loop/replay.sh [--speed 15]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BAKED="$HERE/baked"; SPEED=15
while [ $# -gt 0 ]; do
  case "$1" in
    --speed) SPEED="$2"; shift 2 ;;
    -h|--help) sed -n 2,4p "$0"; exit 0 ;;
    *) echo "Unknown option $1" >&2; exit 1 ;;
  esac
done
[ -f "$BAKED/run.json" ] || { echo "No recorded run in $BAKED. Record one with: bash demo/module-2-loop/run.sh --bake" >&2; exit 1; }
. "$HERE/lib/ui.sh"
pause() { if [ -t 0 ]; then printf '%s[enter]%s' "$D" "$R"; read -r _; fi; }
took() { awk -v k="$1" '$1==k{printf "%dm%02ds", $2/60, $2%60}' "$BAKED/times"; }
RAN="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).ranAt)' "$BAKED/run.json")"
# Eval output, a line at a time, as if it were running.
play() { while IFS= read -r l; do printf '%s\n' "$l"; sleep 0.03; done < "$1"; }

clear 2>/dev/null || true
echo "${D}Recorded $RAN. Real Claude Code sessions and eval runs; playback is ${SPEED}x.${R}"
banner "1. A situation arrives" "not a rule, a story"
show_md "$HERE/situation.md"
pause
banner "2. Claude writes the grader first" "test first: no skill change yet ($(took 1-grader))"
node "$HERE/lib/replay-stage.mjs" "$BAKED/1-grader.jsonl" --speed "$SPEED"
pause
banner "3. You review the grader" "does it check what the situation needs? would a weak spec fail?"
cat "$BAKED/req-rollout.md"
pause
banner "4. Run it: red" "the starter skill doesn't know this yet ($(took eval-red))"
play "$BAKED/eval-red.txt"
pause
banner "5. Claude changes the skill" "until the grader passes ($(took 2-skill))"
node "$HERE/lib/replay-stage.mjs" "$BAKED/2-skill.jsonl" --speed "$SPEED"
echo
cat "$BAKED/skill.diff"
pause
banner "6. Run it again: green" "same grader, changed skill ($(took eval-green))"
play "$BAKED/eval-green.txt"
echo
