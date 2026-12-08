#!/usr/bin/env bash
# A stub spec and source file, so the prompt has something to point at.
set -euo pipefail
mkdir -p intent/ENG-900 src/queue
cat > intent/ENG-900/spec.md <<'END'
# ENG-900 spec: shout
## Acceptance criteria
1. `shout("hi")` returns `HI!`.
2. Empty input returns an empty string.
END
cat > src/queue/worker.ts <<'END'
// Drains the queue in batches and retries failures.
export function drain(): void {}
END
