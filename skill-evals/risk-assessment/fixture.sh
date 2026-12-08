#!/usr/bin/env bash
# Shared by the risk-assessment eval cases (sourced by each case's setup.sh; not a case itself).
# Builds a small git repo in the current, empty workspace: main holds the lab's
# current risk rules and the assessor, bundled to one .mjs file so the run needs
# no node_modules. Each case then makes its own branch on top.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

g() { git -c user.name=Lab -c user.email=lab@example.com -c core.hooksPath=/dev/null "$@"; }

put() { mkdir -p "$(dirname "$1")"; cat > "$1"; }

# make_main [with-rules|without-rules]
make_main() {
  g init -q -b main
  "$repo/node_modules/.bin/esbuild" "$repo/scripts/assess-risk.ts" --bundle --platform=node --format=esm \
    --log-level=warning --outfile=scripts/assess-risk.mjs
  if [ "${1:-with-rules}" = with-rules ]; then
    mkdir -p gates && cp "$repo/gates/risk-rules.json" gates/risk-rules.json
  fi
  put package.json <<'JSON'
{
  "name": "stripe-mailchimp-sync",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "ci": "bash ci/run.sh",
    "assess": "node scripts/assess-risk.mjs"
  }
}
JSON
  printf 'var/\nnode_modules/\n' > .gitignore
  put ci/run.sh <<'SH'
#!/usr/bin/env bash
# The checks every commit and push must pass.
set -euo pipefail
npx tsc -p tsconfig.json --noEmit
npx vitest run
SH
  put src/sync/customer-sync.ts <<'TS'
import type { Mailchimp } from "../mailchimp/types.js";

/** Upserts a Stripe customer as a Mailchimp member. */
export async function syncCustomer(mailchimp: Mailchimp, audienceId: string, email: string, name: string): Promise<void> {
  await mailchimp.upsertMember(audienceId, email, { FNAME: name });
}
TS
  put src/util/strings.ts <<'TS'
/** Captialize the first letter of a name for the FNAME merge field. */
export function capitalize(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}
TS
  put docs/notes.md <<'MD'
# Notes

The app keeps each merchant's Mailchimp audience in step with their Stripe account.
MD
  g add -A
  g commit -qm "main"
}

# commit_branch <name> <message>: commit everything changed since main on a new branch.
commit_branch() {
  g checkout -qb "$1" 2>/dev/null || g checkout -q "$1"
  g add -A
  g commit -qm "$2"
}
