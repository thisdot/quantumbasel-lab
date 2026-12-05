#!/usr/bin/env bash
# Scores your build against the trainers' hidden checks for one ticket.
#   npm run score ENG-118      (or ENG-121, ENG-131)
# Run it yourself, in your own terminal, once the hands-off build is done.
# Claude is not allowed to run it: the build has to stand on the spec alone.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  ENG-118|ENG-121|ENG-131) ;;
  *) echo "usage: npm run score ENG-118   (or ENG-121, ENG-131)" >&2; exit 1 ;;
esac
echo "Scoring your working copy against the $1 checks..."
# One line per check and the totals; no test code, so the score names each rule but doesn't hand over the answer.
set +o pipefail
bash trainer/run-acceptance.sh --ticket "$1" --here 2>&1 \
  | grep -E '^ +(✓|×) |^ +Tests |^NOTE|^Error|npm (ERR|error)' \
  | sed -E -e 's#trainer/acceptance/[a-z-]+\.acceptance\.test\.ts > ##' -e 's/ [0-9]+ms$//'
