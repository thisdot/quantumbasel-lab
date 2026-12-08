#!/usr/bin/env bash
# Maintainers only: record the checksums of fakes/ after an intended change.
# CI fails whenever fakes/ doesn't match this list.
set -euo pipefail
cd "$(dirname "$0")/.."
# The fakes must still behave like the real APIs before their new state is recorded.
npx vitest run --config trainer/fakes.vitest.config.ts
cd fakes
find . -type f ! -name SHA256SUMS | LC_ALL=C sort | sed 's|^\./||' | xargs shasum -a 256 > SHA256SUMS
echo "Updated fakes/SHA256SUMS ($(wc -l < SHA256SUMS | tr -d ' ') files)"
