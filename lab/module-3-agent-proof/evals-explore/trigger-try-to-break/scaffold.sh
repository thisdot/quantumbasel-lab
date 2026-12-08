#!/usr/bin/env bash
# A ticket and its intent, so the prompts have something to point at.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
mkdir -p tickets intent/ENG-118 docs src
cp "$repo/tickets/ENG-118-checkout-consent.md" tickets/
cp -R "$repo/docs/vendors" docs/
cp "$repo/src/lab-interfaces.ts" src/
printf '# ENG-118 intent\n\n## Problem\nCheckout buyers who did not opt in get marketing email.\n\n## Proposed outcome\nOnly buyers who opted in are subscribed.\n' > intent/ENG-118/intent.md
