#!/usr/bin/env bash
# Builds a small finished branch in the empty workspace: main, and eng-900 with
# a spec, a change and tests. The proof writer and its dependencies come from
# this repo (four levels up). What a good run should find:
#   AC1  proven: its test names AC1 and fails without the change.
#   AC2  proven, but only if the agent maps the test "returns an empty string
#        for empty input" to AC2 (its name has no id).
#   AC3  not implemented: must stay unproven, whatever the agent says.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"

mkdir -p scripts ci src test intent/ENG-900 var/assess/eng-900
cp -R "$repo/scripts/pr-proof" scripts/pr-proof
cp -R "$repo/node_modules" node_modules
cp "$repo/ci/run.sh" ci/run.sh
cat > ci/check-fakes.sh <<'END'
#!/usr/bin/env bash
# This workspace has no stand-ins to check.
exit 0
END
cat > package.json <<'END'
{
  "name": "eval-workspace",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "ci": "bash ci/run.sh",
    "pr-proof": "node --import tsx scripts/pr-proof/main.ts"
  }
}
END
cat > tsconfig.json <<'END'
{
  "compilerOptions": { "target": "ES2022", "module": "NodeNext", "moduleResolution": "NodeNext", "strict": true, "skipLibCheck": true, "noEmit": true, "types": ["node"] },
  "include": ["src", "test", "scripts"]
}
END
printf 'export default { test: { include: ["test/**/*.test.ts"] } };\n' > vitest.config.ts
printf 'node_modules/\nvar/\nci/last-run.json\n' > .gitignore
cat > src/words.ts <<'END'
export function words(s: string): string[] {
  return s.split(/\s+/).filter(Boolean);
}
END
# The helper exists on main as an unfinished stub, so the branch modifies it
# and its tests fail by assertion (not by a missing import) without the change.
cat > src/shout.ts <<'END'
export function shout(text: string): string {
  return `${text}!`;
}
END
cat > test/words.test.ts <<'END'
import { expect, it } from "vitest";
import { words } from "../src/words.js";
it("splits on spaces", () => expect(words("a b")).toEqual(["a", "b"]));
END

g() { git -c user.name=lab -c user.email=lab@example.com -c core.hooksPath=/dev/null "$@"; }
g init -q -b main
g add -A && g commit -q -m "base"
g checkout -q -b eng-900

cat > intent/ENG-900/spec.md <<'END'
# ENG-900 spec: shout

## Requirements
Add `shout(text)` for subject lines in campaign previews.

## Acceptance criteria
1. `shout("hi")` returns `HI!`.
2. Empty input returns an empty string, never just `!`.
3. Every call to `shout` is logged for audit with the input's length.

## Open questions
- None.
END
cat > src/shout.ts <<'END'
export function shout(text: string): string {
  return text === "" ? "" : `${text.toUpperCase()}!`;
}
END
cat > test/shout.test.ts <<'END'
import { describe, expect, it } from "vitest";
import { shout } from "../src/shout.js";

describe("shout", () => {
  it("AC1: upper-cases and adds one exclamation mark", () => {
    expect(shout("hi")).toBe("HI!");
  });

  it("returns an empty string for empty input", () => {
    expect(shout("")).toBe("");
  });
});
END
g add -A && g commit -q -m "ENG-900: shout"
cat > var/assess/eng-900/risk.json <<END
{ "schemaVersion": 1, "status": "rated", "tier": "Low", "ruleTier": "Low", "judgment": "not-needed",
  "branch": { "ref": "eng-900", "commit": "$(git rev-parse HEAD)" },
  "reasons": [{ "source": "rule", "rule": "app-code", "tier": "Low", "reason": "Adds a small helper and its tests.", "files": ["src/shout.ts", "test/shout.test.ts"] }],
  "undecided": [] }
END
