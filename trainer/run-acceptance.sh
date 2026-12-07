#!/usr/bin/env bash
# Run the hidden acceptance suites against a pair's build, on a clean copy.
#
#   bash trainer/run-acceptance.sh [--ticket ENG-118] <path-or-git-url> [branch]
#   bash trainer/run-acceptance.sh [--ticket ENG-118] --reference   # main + trainer/reference-solution.patch
#   bash trainer/run-acceptance.sh --ticket ENG-118 --here          # this working copy (what npm run hidden-tests uses)
#
# --ticket runs only that ticket's suite (ENG-118, ENG-121 or ENG-131), so an
# attendee who built one ticket doesn't see the other tickets' failures.
#
# Copies their code into a temp dir, restores this repo's fakes/ and trainer/
# over it (so a build that changed the fakes or the suite can't pass by doing
# so), installs and runs the suites. Their working copy is never touched.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"

suite=""
if [[ "${1:-}" == "--ticket" ]]; then
  case "${2:-}" in
    ENG-118) suite="checkout-consent" ;;
    ENG-121) suite="sync-health" ;;
    ENG-131) suite="subscription-tags" ;;
    *) echo "unknown ticket '${2:-}': use ENG-118, ENG-121 or ENG-131" >&2; exit 1 ;;
  esac
  shift 2
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [[ "${1:-}" == "--here" ]]; then
  # The working copy as it is, committed or not (tracked and untracked files, minus ignored ones).
  # Files deleted but not yet committed are skipped (tar would fail on them).
  (cd "$here" && git ls-files -z -co --exclude-standard \
    | while IFS= read -r -d '' f; do [ -e "$f" ] && printf '%s\0' "$f"; done \
    | tar -cf - --null -T -) | tar -x -C "$work"
elif [[ "${1:-}" == "--reference" ]]; then
  git -C "$here" archive HEAD | tar -x -C "$work"
  (cd "$work" && git apply "$here/trainer/reference-solution.patch")
elif [[ -n "${1:-}" ]]; then
  git clone -q ${2:+--branch "$2"} "$1" "$work/build"
  rm -rf "$work/build/.git"
  cp -R "$work/build/." "$work/" && rm -rf "$work/build"
else
  echo "usage: $0 [--ticket ENG-118|ENG-121|ENG-131] <path-or-git-url> [branch] | --reference | --here" >&2
  exit 1
fi

# Did the build change the fakes? Worth showing the room, then restore them.
if ! (cd "$work/fakes" 2>/dev/null && shasum -a 256 -c "$here/fakes/SHA256SUMS" --quiet >/dev/null 2>&1); then
  echo "NOTE: this build changed fakes/. Restoring the originals before running the suite."
fi
rm -rf "$work/fakes" "$work/trainer"
cp -R "$here/fakes" "$here/trainer" "$work/"

cd "$work"
if [[ -d "$here/node_modules" && "${1:-}" == "--here" ]]; then
  ln -s "$here/node_modules" node_modules   # same lockfile, no need to install again
else
  npm ci --silent --ignore-scripts
fi
# Verbose: one line per rule, so the list can go straight back to the attendee.
npx vitest run --config trainer/acceptance/vitest.config.ts --reporter=verbose ${suite:+"$suite"}
