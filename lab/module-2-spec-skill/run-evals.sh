#!/usr/bin/env bash
# Runs the module 2 evals against the team skills in .claude/skills/.
#   bash lab/module-2-spec-skill/run-evals.sh [claude plugin eval options]
# e.g. --eval-dir evals-round-1, --eval-dir evals-triggers, --case ENG-118, --ablation none, --runs 3
#
# claude plugin eval needs a plugin, so this wraps a copy of the skills and the
# eval cases in a throwaway plugin. Your files aren't changed.
set -euo pipefail
cd "$(dirname "$0")/../.."
here=lab/module-2-spec-skill
plugin="$(mktemp -d)/team-skills"
mkdir -p "$plugin/.claude-plugin" "$plugin/skills"
echo '{ "name": "team-skills", "version": "0.0.0" }' > "$plugin/.claude-plugin/plugin.json"
cp -R .claude/skills/intent-writing .claude/skills/spec-writing "$plugin/skills/"
shopt -s nullglob
# Round 0 and the trigger cases live here; rounds 1-3 live with the trainers'
# material, because they grade rules module 1 asks you to find for yourself.
evals=("$here"/evals "$here"/evals-* trainer/module-2-spec-skill/rounds/evals-round-*)
if [ ${#evals[@]} -eq 0 ]; then
  echo "No eval cases found in $here." >&2
  exit 2
fi
cp -R "${evals[@]}" "$plugin/"
mkdir -p "$here/results"
claude plugin eval "$plugin" --trust-plugin --scaffold --no-publish --runs 1 \
  --report "$here/results/report-$(date +%Y%m%d-%H%M%S).html" --allow-tools Write "$@"
