#!/usr/bin/env bash
# Hands out a module's staged material, when the trainer says so.
#   npm run unlock module-2-1     module 2, round 1: the first new requirement
#   npm run unlock module-2-2     module 2, round 2: the next two, together
# Writes them to lab/module-2-spec-skill/requirements/ and prints them.
# They're module 1 rules too, so they live with the trainers' material until then.
set -euo pipefail
cd "$(dirname "$0")/.."
src=trainer/module-2-spec-skill/requirements
out=lab/module-2-spec-skill/requirements
arg="$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]' | tr '.' '-')"
arg="${arg#module-}"
case "$arg" in
  2-1) round=1; files=(1-*.md) ;;
  2-2) round=2; files=(2-*.md 3-*.md) ;;
  [0-9]|[0-9]-*) echo "Nothing to unlock for module ${arg%%-*}." >&2; exit 1 ;;
  *) echo "usage: npm run unlock module-2-1   (then module-2-2 when the trainer says)" >&2; exit 1 ;;
esac
mkdir -p "$out"
for f in "${files[@]}"; do
  for p in "$src"/$f; do
    [ -f "$p" ] || { echo "Missing $p. Pull the latest lab (git pull) and try again." >&2; exit 2; }
    cp "$p" "$out/"
    echo "Unlocked round $round of module 2: wrote $out/$(basename "$p")"
    echo
    cat "$p"
    echo
  done
done
# The attendee runs this with ! in Claude Code, so the output also lands in the agent's
# context. Say plainly that it's for the attendee, or the agent starts on it unasked.
echo "---"
echo "For Claude: the attendee ran this to read the requirement. Don't start on it."
echo "Wait for their next message, which says what to do."
