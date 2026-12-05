#!/usr/bin/env bash
# The stinger, live: one sentence in, a proven change out, nobody watching.
#
#   bash demo/stinger/run.sh                 # the default intent
#   bash demo/stinger/run.sh --intent "..."  --id some-id
#   bash demo/stinger/run.sh --bake          # also save the run for replay.sh
#
# Runs Claude Code three times (claude -p, your subscription, no API key), each
# a fresh session that knows only what the files say:
#   1. spec    intent-writing + spec-writing + plan-writing skills -> intent/<id>/{intent,spec,plan}.md
#   2. build   agent-proof skill: tests per acceptance criterion, code, evidence.md
#   3. review  pr-evidence skill, a session that didn't write the code -> intent/<id>/pr.md
# then checks the agent's claims itself (lib/checks.sh): CI, tests fail on the
# old code and pass on the new, before/after scenario, protected files, guardrail blocks.
#
# Works in a throwaway git worktree on branch stinger/<time>. Nothing is pushed.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(git -C "$HERE" rev-parse --show-toplevel)"
ID="first-purchase-date"
INTENT="Merchants want to find first-time buyers in Mailchimp: record the date of each person's first purchase."
BAKE=0
BASE="${STINGER_BASE:-main}"
while [ $# -gt 0 ]; do
  case "$1" in
    --intent) INTENT="$2"; shift 2 ;;
    --id) ID="$2"; shift 2 ;;
    --bake) BAKE=1; shift ;;
    --base) BASE="$2"; shift 2 ;;
    -h|--help) sed -n 2,18p "$0"; exit 0 ;;
    *) echo "Unknown option $1 (see --help)" >&2; exit 1 ;;
  esac
done

command -v claude >/dev/null || { echo "Claude Code (claude) isn't installed." >&2; exit 1; }
[ -d "$REPO/node_modules" ] || { echo "Run npm install in $REPO first." >&2; exit 1; }

STAMP="$(date +%Y%m%d-%H%M%S)"
RUN="${STINGER_RUNS:-$HOME/qb-stinger}/$STAMP"
WT="$RUN/repo"
LOG="$RUN/log"
BRANCH="stinger/$STAMP"
mkdir -p "$LOG"
. "$HERE/lib/ui.sh"

banner "One sentence in" "$INTENT"
step "Setting up an isolated copy of the repo ($BRANCH)"
git -C "$REPO" worktree add -q -b "$BRANCH" "$WT" "$BASE"
ln -s "$REPO/node_modules" "$WT/node_modules"
exclude="$(git -C "$WT" rev-parse --git-path info/exclude)"
case "$exclude" in /*) ;; *) exclude="$WT/$exclude" ;; esac
mkdir -p "$(dirname "$exclude")"
grep -qx '/node_modules' "$exclude" 2>/dev/null || echo '/node_modules' >> "$exclude"

step "Installing the team's setup: skills and guardrails"
rm -rf "$WT/.claude/skills"
mkdir -p "$WT/.claude"
cp -R "$HERE/kit/.claude/." "$WT/.claude/"
(cd "$WT" && git add .claude && git commit -q -m "Team setup: skills and guardrails" >"$LOG/setup-ci.txt" 2>&1) \
  || { echo "The setup commit failed its checks; see $LOG/setup-ci.txt" >&2; exit 1; }
git -C "$WT" rev-parse HEAD > "$LOG/setup-sha"
for s in "$WT"/.claude/skills/*/; do echo "    skill  $(basename "$s")"; done
echo "    guard  .claude/hooks/guard.mjs + deny rules in .claude/settings.json"

TOOLS="Read,Glob,Grep,Edit,Write,Skill,TodoWrite,Bash(npm test*),Bash(npm run *),Bash(npx vitest *),Bash(npx tsc *),Bash(npx tsx *),Bash(git status*),Bash(git diff*),Bash(git log*),Bash(git show*),Bash(git add *),Bash(git commit *),Bash(ls*),Bash(cat *),Bash(head *),Bash(tail *),Bash(wc *),Bash(grep *),Bash(mkdir *)"
status=0
for stage in 1-spec 2-build 3-review; do
  case "$stage" in
    1-spec) title="Intent, spec and plan (intent-writing, spec-writing, plan-writing)" ;;
    2-build) title="Build it and prove it (agent-proof), fresh session" ;;
    3-review) title="Independent review and PR description (pr-evidence), fresh session" ;;
  esac
  banner "Stage ${stage%%-*}" "$title"
  prompt="$(sed -e "s|{{ID}}|$ID|g" -e "s|{{BASE}}|$(cat "$LOG/setup-sha" | cut -c1-7)|g" "$HERE/prompts/$stage.md" | INTENT="$INTENT" node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(s.replaceAll("{{INTENT}}",process.env.INTENT)))')"
  set +e
  (cd "$WT" && STINGER_LOG_DIR="$LOG" claude -p "$prompt" \
      --permission-mode dontAsk --permission-prompts none \
      --allowedTools "$TOOLS" ${STINGER_MODEL:+--model "$STINGER_MODEL"} \
      --output-format stream-json --verbose) \
    | node "$HERE/lib/stamp.mjs" "$LOG/$stage.jsonl"
  ps=("${PIPESTATUS[@]}"); rc=${ps[0]}; [ "$rc" -eq 0 ] && rc=${ps[1]}
  set -e
  if [ "$rc" -ne 0 ]; then echo "Stage $stage did not finish cleanly (exit $rc). Carrying on to the checks." >&2; status=1; fi
done

banner "Checked by the pipeline, not the agent" "CI, revert check, before/after, guardrails"
bash "$HERE/lib/checks.sh" "$WT" "$LOG" "$ID" | tee "$LOG/checks.md"

printf '{"id":"%s","intent":%s,"branch":"%s","ranAt":"%s","claude":"%s"}\n' "$ID" \
  "$(INTENT="$INTENT" node -e 'process.stdout.write(JSON.stringify(process.env.INTENT))')" \
  "$BRANCH" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(claude --version 2>/dev/null | head -1)" > "$LOG/run.json"

if [ "$BAKE" -eq 1 ]; then
  step "Saving this run for replay.sh ($HERE/baked)"
  rm -rf "$HERE/baked"; mkdir -p "$HERE/baked/docs"
  cp "$LOG"/*.jsonl "$LOG/checks.md" "$LOG/run.json" "$HERE/baked/"
  cp "$WT/intent/$ID/"*.md "$HERE/baked/docs/" 2>/dev/null || true
  git -C "$WT" format-patch -q --stdout "$(cat "$LOG/setup-sha")..HEAD" > "$HERE/baked/branch.patch"
  for f in "$LOG"/scenario-*.txt; do [ -e "$f" ] && cp "$f" "$HERE/baked/"; done
fi

banner "Proven PR out" "intent/$ID/pr.md on branch $BRANCH"
[ -f "$WT/intent/$ID/pr.md" ] && show_md "$WT/intent/$ID/pr.md"
echo
echo "Worktree: $WT"
echo "Logs:     $LOG"
echo "Diff:     git -C \"$WT\" diff $(cat "$LOG/setup-sha")..HEAD"
echo "Clean up: git -C \"$REPO\" worktree remove --force \"$WT\" && git -C \"$REPO\" branch -D $BRANCH"
exit $status
