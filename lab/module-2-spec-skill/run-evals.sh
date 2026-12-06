#!/usr/bin/env bash
# Runs the module 2 evals against the team skills in .claude/skills/.
#   bash lab/module-2-spec-skill/run-evals.sh [--baseline] [claude plugin eval options]
# e.g. --eval-dir evals-card-1, --eval-dir evals-round-3, --eval-dir evals-triggers, --case ENG-118, --runs 3
# --baseline also runs every case with no skills, for comparison. Six cases run at once.
# Exits 1 when any case doesn't pass; that's expected before you've added a requirement.
#
# claude plugin eval needs a plugin, so this wraps a copy of the skills and the
# eval cases in a throwaway plugin. Your files aren't changed.
set -euo pipefail
cd "$(dirname "$0")/../.."
here=lab/module-2-spec-skill
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
plugin="$tmp/team-skills"
ablation=(--ablation none)
if [ "${1:-}" = "--baseline" ]; then ablation=(); shift; fi
mkdir -p "$plugin/.claude-plugin" "$plugin/skills"
echo '{ "name": "team-skills", "version": "0.0.0" }' > "$plugin/.claude-plugin/plugin.json"
# Every skill in .claude/skills/, with any reference files in its folder.
cp -R "${SKILLS_DIR:-.claude/skills}/." "$plugin/skills/"   # SKILLS_DIR: test skills kept elsewhere
shopt -s nullglob
# The team's cases, your evals-card-* folders and the trigger cases live here; round 3 lives with the trainers'
# material, because it grades rules module 1 asks you to find for yourself.
evals=("$here"/eval[s] "$here"/evals-* trainer/module-2-spec-skill/rounds/evals-round-*)
if [ ${#evals[@]} -eq 0 ]; then
  echo "No eval cases found in $here." >&2
  exit 2
fi
cp -R "${evals[@]}" "$plugin/"
mkdir -p "$here/results"
claude plugin eval "$plugin" --trust-plugin --scaffold --no-publish --runs 1 -j 6 ${ablation[@]+"${ablation[@]}"} \
  --report "$here/results/report-$(date +%Y%m%d-%H%M%S).html" --allow-tools Write "$@"
