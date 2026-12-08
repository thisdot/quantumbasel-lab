#!/usr/bin/env bash
# Fails if anything in fakes/ differs from what the trainers shipped:
# a changed, added or removed file. Works from a git clone or a zip.
#   FAKES_BASE=<git ref>  also compare against that ref, e.g. FAKES_BASE=origin/main
set -uo pipefail
cd "$(dirname "$0")/.."

fail=0
expected=$(cut -c67- fakes/SHA256SUMS | LC_ALL=C sort)
actual=$(cd fakes && find . -type f ! -name SHA256SUMS | sed 's|^\./||' | LC_ALL=C sort)
if [ "$expected" != "$actual" ]; then
  echo "fakes/: files added or removed:"
  diff <(echo "$expected") <(echo "$actual") | grep '^[<>]' | sed 's/^</  removed:/; s/^>/  added:/'
  fail=1
fi
if ! (cd fakes && shasum -a 256 -c SHA256SUMS --quiet 2>/dev/null); then
  echo "fakes/: files changed (see above)"
  fail=1
fi
if [ -n "${FAKES_BASE:-}" ] && ! git diff --quiet "$FAKES_BASE" -- fakes; then
  echo "fakes/ differs from $FAKES_BASE:"
  git diff --stat "$FAKES_BASE" -- fakes
  fail=1
fi
if [ "$fail" -ne 0 ]; then
  echo "The fakes stand in for Stripe and Mailchimp and must not change. Revert fakes/ and fix the app instead."
fi
exit "$fail"
