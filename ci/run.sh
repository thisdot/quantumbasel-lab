#!/usr/bin/env bash
# The checks every push must pass (there is no CI server; .githooks/pre-push
# runs this). Writes the result to ci/last-run.json, stamped with the commit
# and, when the working tree is clean, the tree that was checked.
#   CI_SKIP="test"  leaves out the named steps (space-separated). The PR proof
#                   writer uses this: it runs the tests itself, at the branch head.
set -uo pipefail
cd "$(dirname "$0")/.."
# A git hook runs this with GIT_DIR and friends set to the repo being pushed.
# Tests that build temp repos would inherit them and commit into this repo
# (and its other worktrees), so clear them; git finds the repo from here.
unset $(git rev-parse --local-env-vars 2>/dev/null)

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
results=()
status=pass

run_step() {
  local name=$1; shift
  case " ${CI_SKIP:-} " in *" $name "*) return 0 ;; esac
  local out
  if out=$("$@" 2>&1); then
    results+=("{\"step\":\"$name\",\"status\":\"pass\"}")
    echo "✓ $name"
  else
    status=fail
    local tail
    tail=$(printf '%s' "$out" | tail -n 40 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify(s)))')
    results+=("{\"step\":\"$name\",\"status\":\"fail\",\"output\":$tail}")
    echo "✗ $name"
    printf '%s\n' "$out" | tail -n 40
  fi
}

run_step fakes-unchanged bash ci/check-fakes.sh
run_step typecheck npx tsc -p tsconfig.json --noEmit
run_step test npx vitest run

# The commit alone can be wrong (in a pre-commit hook HEAD is still the parent),
# so also record the tree the checks ran on; with uncommitted changes there is
# no such tree, and the record says so.
commit=$(git rev-parse --short HEAD 2>/dev/null || echo none)
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
  tree=""; dirty=true
else
  tree=$(git rev-parse 'HEAD^{tree}' 2>/dev/null || true); dirty=false
fi
joined=$(IFS=,; echo "${results[*]:-}")
printf '{"startedAt":"%s","commit":"%s","tree":"%s","dirty":%s,"status":"%s","steps":[%s]}\n' \
  "$started" "$commit" "$tree" "$dirty" "$status" "$joined" > ci/last-run.json
echo "checks: $status (ci/last-run.json)"
[ "$status" = pass ]
