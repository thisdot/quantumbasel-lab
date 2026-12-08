#!/usr/bin/env bash
# Runs in the empty workspace before Claude starts (only with --scaffold).
# Copies what the spec needs from this repo: the ticket, the files its links: line
# names, docs/vendors/ and gates/spec-criteria.md. The repo is two levels up from here.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
for f in tickets/ENG-118-checkout-consent.md ops/support/SUP-4471.md docs/vendors gates/spec-criteria.md; do
  mkdir -p "$(dirname "$f")"
  cp -R "$repo/$f" "$f"
done
