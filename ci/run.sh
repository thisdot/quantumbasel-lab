#!/usr/bin/env bash
# The checks every commit and push must pass (there is no CI server; the git
# hooks in .githooks/ run this). Writes the result to ci/last-run.json.
set -uo pipefail
cd "$(dirname "$0")/.."

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
results=()
status=pass

run_step() {
  local name=$1; shift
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

joined=$(IFS=,; echo "${results[*]}")
printf '{"startedAt":"%s","commit":"%s","status":"%s","steps":[%s]}\n' \
  "$started" "$(git rev-parse --short HEAD 2>/dev/null || echo none)" "$status" "$joined" > ci/last-run.json
echo "checks: $status (ci/last-run.json)"
[ "$status" = pass ]
