#!/usr/bin/env bash
# The stinger, performed from a run recorded earlier (run.sh --bake). No model
# calls, no network: safe to run on stage. The agent part takes about 80 s at the default speed.
#
#   bash demo/stinger/replay.sh                  # the whole thing
#   bash demo/stinger/replay.sh --speed 40       # faster (default 6x real time)
#   bash demo/stinger/replay.sh --checkout       # also put the recorded change on a
#                                                # local branch so you can open the diff
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(git -C "$HERE" rev-parse --show-toplevel)"
BAKED="${STINGER_BAKED:-$HERE/baked}"
SPEED=6; CHECKOUT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --speed) SPEED="$2"; shift 2 ;;
    --checkout) CHECKOUT=1; shift ;;
    -h|--help) sed -n 2,9p "$0"; exit 0 ;;
    *) echo "Unknown option $1" >&2; exit 1 ;;
  esac
done
[ -f "$BAKED/run.json" ] || { echo "No recorded run in $BAKED. Record one with: bash demo/stinger/run.sh --bake" >&2; exit 1; }
. "$HERE/lib/ui.sh"
pause() { if [ -t 0 ]; then printf '%s[enter]%s' "$D" "$R"; read -r _; fi; }

INTENT="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).intent)' "$BAKED/run.json")"
ID="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).id)' "$BAKED/run.json")"
RAN="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).ranAt)' "$BAKED/run.json")"

clear 2>/dev/null || true
banner "One sentence in" "$INTENT"
echo "${D}Recorded $RAN. Three fresh Claude Code sessions, nobody watching. Timestamps are real; playback is ${SPEED}x.${R}"
echo
echo "The team's setup in the repo:"
for s in "$HERE"/kit/.claude/skills/*/; do echo "    skill  $(basename "$s")"; done
echo "    guard  .claude/hooks/guard.mjs + deny rules in .claude/settings.json"
pause
node "$HERE/lib/replay.mjs" "$BAKED" --speed "$SPEED"
echo
pause
banner "Checked by the pipeline, not the agent" "CI, revert check, before/after, guardrails"
show_md "$BAKED/checks.md"
pause
banner "Proven PR out" "what the human reads before deciding to merge"
show_md "$BAKED/docs/pr.md"
pause
banner "Where each part came from" ""
cat <<CARD
  ${B}Module 1  Specs${R}            intent -> spec -> plan; the approved files carry what the human knew
  ${B}Module 2  Standardization${R}  the team's skills hold the org's requirements: data owner, retention,
                             rollout, rollback, scope, decisions left for the reviewer
                             repo guardrails: what no agent may touch, enforced, not requested
  ${B}Module 3  Agent proof${R}      a test per acceptance criterion, failing before and passing after,
                             a before/after run, the recorded Mailchimp calls
  ${B}You${R}                        read the evidence, decide the open questions, merge
CARD

if [ "$CHECKOUT" -eq 1 ]; then
  WT="${STINGER_RUNS:-$HOME/qb-stinger}/replay-$(date +%H%M%S)"
  git -C "$REPO" worktree add -q -b "stinger/replay-$(date +%H%M%S)" "$WT" main
  (cd "$WT" && git -c core.hooksPath=/dev/null am -q "$BAKED/branch.patch")
  echo; echo "Recorded change applied in $WT (diff: git -C \"$WT\" diff main)"
fi
