#!/usr/bin/env bash
# Runs in the empty workspace before Claude starts (only with --scaffold).
# Copies the lab app as it ships, without git history, trainer material, the
# lecture demo, earlier runs or the skills (the plugin under test brings those),
# then copies node_modules so tests and the explore commands run offline.
# Bash in eval runs can only write inside the workspace, so nothing is linked.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
tar -C "$repo" -cf - \
  --exclude=./.git --exclude=./node_modules --exclude=./trainer --exclude=./demo \
  --exclude=./var --exclude=./lab --exclude=./evals --exclude=./.claude/skills \
  --exclude=./ci/last-run.json --exclude=./.claude-plugin . | tar -xf -
cp -R "$repo/node_modules" node_modules
git init -q && git add -A && git -c user.name=eval -c user.email=eval@example.invalid commit -qm "lab as shipped"
