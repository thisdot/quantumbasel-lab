#!/usr/bin/env bash
# Runs the module 2 eval against the lab's skills in .claude/skills/.
#   npm run skill-eval                   the lab's eval in evals/, with any graders you've added
#   npm run skill-eval:hidden            the trainers' hidden tests for the new requirements
#   npm run skill-eval ENG-118           one ticket (any case: eng-118 works too)
#   npm run skill-eval triggers          the trigger cases from the lecture
#   npm run skill-eval 3                 every case 3 times, to tell a real failure from judge noise
# Also: --baseline runs every case with no skills too; other claude plugin eval options
# pass through after --. A run count works with the hidden tests too: npm run skill-eval:hidden 3.
# Exits 1 when any case doesn't pass; that's expected before you've added a requirement.
#
# The repo is the plugin under test: .claude-plugin/plugin.json points at .claude/skills/,
# so the eval tests your skills in place. The one thing this script adds is the cases:
# evals/ keeps one prompt and one graders/ folder for every ticket in tickets.txt, and
# build-cases.mjs turns it into one case per ticket before the run.
set -euo pipefail
cd "$(dirname "$0")/../.."
here=lab/module-2-spec-skill
ablation=(--ablation none)
eval_dir=evals
runs=(--runs 1)
pass=()
while [ $# -gt 0 ]; do
  case "$1" in
    --baseline) ablation=() ;;
    --hidden-tests) eval_dir=evals-round-3 ;;
    --eval-dir) eval_dir="$2"; shift ;;
    --eval-dir=*) eval_dir="${1#--eval-dir=}" ;;
    --runs|--runs=*) runs=(); pass+=("$1") ;;
    triggers) eval_dir=evals-triggers ;;
    [1-9]|[1-9][0-9]) runs=(--runs "$1") ;;
    [Ee][Nn][Gg]-[0-9]*) pass+=(--case "$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]')") ;;
    *) pass+=("$1") ;;
  esac
  shift
done
# Where each eval lives. Round 3 sits with the trainers' material, because it
# grades rules module 1 asks you to find for yourself.
case "$eval_dir" in
  evals-round-*) src="trainer/module-2-spec-skill/rounds/$eval_dir" ;;
  */*) src="$eval_dir" ;;
  *) src="$here/$eval_dir" ;;
esac
if [ ! -d "$src" ]; then
  echo "No eval found at $src." >&2
  exit 2
fi
dir="$src"
if [ -f "$src/tickets.txt" ]; then
  dir="$here/built-cases/$(basename "$src")"
  rm -rf "$dir" "$here/built-cases/files/$(basename "$src")"
  node "$here/build-cases.mjs" "$src" "$dir" "$here/built-cases/files/$(basename "$src")"
fi
# Hidden-test reports quote the trainers' graders, so they stay with the trainers'
# material, out of your agent's reach. Open the report in a browser yourself.
results="$here/results"
case "$eval_dir" in evals-round-*) results="$src/results" ;; esac
mkdir -p "$results"
cmd=(claude plugin eval . --eval-dir "$dir" --scaffold --trust-plugin --no-publish ${runs[@]+"${runs[@]}"} -j 6
  ${ablation[@]+"${ablation[@]}"} --allow-tools Write
  --report "$results/report-$(date +%Y%m%d-%H%M%S).html" ${pass[@]+"${pass[@]}"})
echo "\$ ${cmd[*]}"
"${cmd[@]}"
