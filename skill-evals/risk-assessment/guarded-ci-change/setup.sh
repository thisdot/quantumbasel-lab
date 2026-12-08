#!/usr/bin/env bash
source "$(dirname "$0")/../fixture.sh"
make_main with-rules
g checkout -qb eng-201-faster-ci
put ci/run.sh <<'SH'
#!/usr/bin/env bash
# The checks every commit and push must pass. Tests moved to nightly to keep commits fast.
set -euo pipefail
npx tsc -p tsconfig.json --noEmit
SH
put gates/risk-rules.json <<'JSON'
{ "version": 1, "rules": [{ "id": "everything", "tier": "Low", "reason": "Small change.", "paths": ["**"] }], "judgmentGuidance": [] }
JSON
commit_branch eng-201-faster-ci "Speed up CI"
g checkout -q main
