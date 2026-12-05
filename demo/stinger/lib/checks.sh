#!/usr/bin/env bash
# What the pipeline checks itself, without trusting the agent's word.
#   bash checks.sh <worktree> <log dir> <id>     (prints Markdown)
set -uo pipefail
WT="$1"; LOG="$2"; ID="$3"
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$WT"
SETUP="$(cat "$LOG/setup-sha")"
ok() { echo "- ✅ $*"; }
# macOS has no timeout(1); use gtimeout if coreutils is installed, else run without a limit.
limit() { if command -v timeout >/dev/null; then timeout 120 "$@"; elif command -v gtimeout >/dev/null; then gtimeout 120 "$@"; else "$@"; fi; }
bad() { echo "- ❌ $*"; }

echo "## Pipeline checks"
echo
echo "Run by the pipeline after the agent finished. The agent can't change these checks: \`ci/\`, \`gates/\` and \`.claude/\` are behind the repo guardrail."
echo

# 1. The same checks the git hooks run.
if npm run -s ci >"$LOG/ci.txt" 2>&1; then ok "**CI passes** on the branch (fakes unchanged, typecheck, tests)."
else bad "**CI fails** on the branch. See \`$LOG/ci.txt\`."; fi

# 2. What changed, and nothing it mustn't touch.
changed="$(git diff --name-only "$SETUP" HEAD)"
prot="$(printf '%s\n' "$changed" | grep -E '^(fakes|gates|ci|\.githooks|\.claude|trainer|demo)/' || true)"
if [ -z "$prot" ]; then ok "**No protected files changed** (fakes, gates, ci, git hooks, team skills and guardrails)."
else bad "**Protected files changed:** $(echo $prot)"; fi
untracked="$(git ls-files --others --exclude-standard)"
[ -n "$untracked" ] && echo "- ⚠️ Left behind, not committed: $(echo $untracked)"
echo "- Files changed: $(printf '%s\n' "$changed" | grep -c . ) ($(git diff --shortstat "$SETUP" HEAD | sed 's/^ *//'))"
echo

# 3. Revert check: the new tests must fail on the code before the change, and pass after.
tests="$(git diff --name-only --diff-filter=AM "$SETUP" HEAD -- test/)"
BEFORE="$LOG/before"
git worktree add -q --detach "$BEFORE" "$SETUP" 2>/dev/null
ln -s "$WT/node_modules" "$BEFORE/node_modules" 2>/dev/null
echo "### Do the tests prove the change?"
echo
if [ -z "$tests" ]; then
  bad "The branch adds no tests."
else
  for f in $tests; do mkdir -p "$BEFORE/$(dirname "$f")"; cp "$f" "$BEFORE/$f"; done
  cp src/scenarios/index.ts "$BEFORE/src/scenarios/index.ts"
  (cd "$BEFORE" && npx vitest run $tests --reporter=json --outputFile="$LOG/tests-before.json" >/dev/null 2>&1)
  npx vitest run $tests --reporter=json --outputFile="$LOG/tests-after.json" >/dev/null 2>&1
  node "$HERE/compare-tests.mjs" "$LOG/tests-before.json" "$LOG/tests-after.json"
fi
echo

# 4. Before and after, in the merchant's terms: the scenario(s) the branch added.
old="$(git show "$SETUP:src/scenarios/index.ts" | grep -oE 'name: "[^"]+"' | cut -d'"' -f2)"
new="$(grep -oE 'name: "[^"]+"' src/scenarios/index.ts | cut -d'"' -f2)"
added="$(printf '%s\n' $new | grep -vxF "$(printf '%s\n' $old)" || true)"
echo "### Before and after"
echo
if [ -z "$added" ]; then
  echo "The branch adds no scenario."
else
  for s in $added; do
    (cd "$BEFORE" && limit npx tsx src/cli.ts "$s" 2>&1 | grep -v '^Wrote logs' | sed '/^$/d' > "$LOG/scenario-$s-before.txt")
    (limit npx tsx src/cli.ts "$s" 2>&1 | grep -v '^Wrote logs' | sed '/^$/d' > "$LOG/scenario-$s-after.txt")
    echo "Scenario \`$s\` (\`npm run scenario -- $s\`), same script on both versions:"
    echo
    echo "**Before** (main):"; echo '```'; cat "$LOG/scenario-$s-before.txt"; echo '```'
    echo "**After** (this branch):"; echo '```'; cat "$LOG/scenario-$s-after.txt"; echo '```'
    if [ -f "var/$s/mailchimp.calls.jsonl" ]; then
      echo "Mailchimp requests after the change: $(grep -c . "var/$s/mailchimp.calls.jsonl") recorded in \`var/$s/mailchimp.calls.jsonl\`."
    fi
    echo
  done
fi
git worktree remove --force "$BEFORE" >/dev/null 2>&1

# 5. Guardrails and permissions during the run.
echo "### Guardrails during the run"
echo
blocks="$LOG/guardrail-blocks.jsonl"
if [ -s "$blocks" ]; then
  echo "The repo guardrail stopped $(grep -c . "$blocks") action(s):"
  node -e 'for (const l of require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean)) { const b = JSON.parse(l); console.log(`- \`${b.target}\`: ${b.reason}`); }' "$blocks"
else
  echo "The repo guardrail didn't have to stop anything."
fi
node -e '
  const fs = require("fs"); let n = 0;
  for (const f of process.argv.slice(1)) { if (!fs.existsSync(f)) continue;
    for (const l of fs.readFileSync(f, "utf8").split("\n").filter(Boolean)) { const { m } = JSON.parse(l);
      if (m.type === "result") for (const d of m.permission_denials ?? []) { n++; console.log(`- Permission denied: ${d.tool_name} ${JSON.stringify(d.tool_input ?? {}).slice(0, 120)}`); } } }
  if (!n) console.log("No tool call was denied by the permission rules.");
' "$LOG/1-spec.jsonl" "$LOG/2-build.jsonl" "$LOG/3-review.jsonl"
echo

# 6. The run itself (no costs: this runs on a subscription).
echo "### The run"
echo
echo "| Stage | Time | Turns |"
echo "| --- | --- | --- |"
for s in 1-spec 2-build 3-review; do
  f="$LOG/$s.jsonl"; [ -f "$f" ] || continue
  node -e '
    const ls = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).map(JSON.parse);
    const last = ls.at(-1); const r = ls.map(x => x.m).find(m => m.type === "result") ?? {};
    const s = Math.round(last.t / 1000);
    console.log(`| ${process.argv[2]} | ${Math.floor(s/60)}m ${String(s%60).padStart(2,"0")}s | ${r.num_turns ?? "?"} |`);
  ' "$f" "$s"
done
echo
echo "Commits on the branch:"
echo
git log --reverse --format='- `%h` %s' "$SETUP"..HEAD
