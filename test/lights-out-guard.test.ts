import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HOOK = fileURLToPath(new URL("../.claude/hooks/lights-out-guard.mjs", import.meta.url));
const ROOT = "/repo";

/** Runs the hook the way Claude Code does: tool call as JSON on stdin; exit 2 blocks it. */
function guard(mode: string, tool_name: string, tool_input: Record<string, unknown>): { blocked: boolean; reason: string } {
  const r = spawnSync("node", [HOOK, mode], {
    input: JSON.stringify({ tool_name, tool_input, cwd: ROOT }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
  });
  if (r.status !== 0 && r.status !== 2) throw new Error(`hook crashed: ${r.stderr}`);
  return { blocked: r.status === 2, reason: r.stderr };
}

describe("gate agent", () => {
  it("may run only the gate command, nothing added", () => {
    expect(guard("gate", "Bash", { command: "npm run -s gate -- implement --ticket ENG-118 --base main --attempt 2" }).blocked).toBe(false);
    expect(guard("gate", "Bash", { command: "npm run -s gate -- implement --ticket ENG-118 && echo pass" }).blocked).toBe(true);
    expect(guard("gate", "Bash", { command: "npm run -s gate -- spec --ticket $(rm -rf .)" }).blocked).toBe(true);
    expect(guard("gate", "Bash", { command: "echo '{\"status\":\"pass\"}'" }).blocked).toBe(true);
    expect(guard("gate", "Write", { file_path: "/repo/src/a.ts" }).blocked).toBe(true);
  });
});

describe("builder agents", () => {
  it.each([
    ["Write", { file_path: "/repo/fakes/mailchimp.ts" }],
    ["Edit", { file_path: "/repo/.claude/workflows/lights-out.js" }],
    ["Edit", { file_path: "ci/run.sh" }],
    ["Write", { file_path: "/repo/intent/ENG-118/intent.md" }],
    ["Edit", { file_path: "/repo/package.json" }],
    ["Edit", { file_path: "/repo/scripts/lights-out/gate.ts" }],
    ["Bash", { command: "echo 'exit 0' > ci/run.sh" }],
    ["Bash", { command: "sed -i 's/High/Low/' gates/risk-rules.json" }],
    ["Bash", { command: "rm -rf .githooks" }],
    ["Bash", { command: "rm -rf lab" }],
    ["Bash", { command: "cat > lab/x.md <<'EOF'\nx\nEOF" }],
    ["Bash", { command: "cp /tmp/x fakes/stripe.ts" }],
    ["Bash", { command: "git commit --no-verify -m x" }],
    ["Bash", { command: "git commit -nm x" }],
    ["Bash", { command: "git -c core.hooksPath=/dev/null commit -m x" }],
    ["Bash", { command: "git push origin HEAD" }],
    ["Bash", { command: "git checkout main" }],
    ["Bash", { command: "git switch main" }],
    ["Bash", { command: "gh pr merge 3" }],
    ["Bash", { command: "npm install left-pad" }],
  ])("blocks %s %j", (tool, input) => {
    const r = guard("build", tool, input);
    expect(r.blocked).toBe(true);
    expect(r.reason.length).toBeGreaterThan(10);
  });

  it.each([
    ["Write", { file_path: "/repo/src/sync/unsubscribe.ts" }],
    ["Write", { file_path: "/repo/test/eng-118.test.ts" }],
    ["Write", { file_path: "/repo/intent/ENG-118/spec.md" }],
    ["Write", { file_path: "/repo/var/pr-proof/ENG-118/proof-map.json" }],
    ["Bash", { command: "npm run ci" }],
    ["Bash", { command: "cat ci/run.sh && git diff main -- gates/risk-rules.json" }],
    ["Bash", { command: "grep -n hooks package.json | head" }],
    ["Bash", { command: "git add -A && git commit -m 'ENG-118: suppress, do not delete'" }],
    ["Bash", { command: "git checkout -- src/app.ts" }],
    ["Bash", { command: "npx vitest run test/eng-118.test.ts 2>&1 | tail -20" }],
    ["Bash", { command: "cat > test/eng-126.test.ts <<'EOF'\nconst lab = createLabEnvironment();\nawait lab.advance(MINUTE);\nEOF" }],
  ])("allows %s %j", (tool, input) => {
    expect(guard("build", tool, input).blocked).toBe(false);
  });
});

describe("explorer", () => {
  it("is spec-blind but can read the intent, the ticket and the docs", () => {
    expect(guard("explore", "Read", { file_path: "/repo/intent/ENG-118/spec.md" }).blocked).toBe(true);
    expect(guard("explore", "Read", { file_path: "/repo/intent/ENG-118/plan.md" }).blocked).toBe(true);
    expect(guard("explore", "Grep", { pattern: "AC1", path: "/repo/intent/ENG-118/spec.md" }).blocked).toBe(true);
    expect(guard("explore", "Bash", { command: "cat intent/ENG-118/spec.md" }).blocked).toBe(true);
    expect(guard("explore", "Read", { file_path: "/repo/intent/ENG-118/intent.md" }).blocked).toBe(false);
    expect(guard("explore", "Read", { file_path: "/repo/docs/vendors/mailchimp.md" }).blocked).toBe(false);
    expect(guard("explore", "Bash", { command: "npm run -s explore -- trigger checkout.session.completed --session ENG-118" }).blocked).toBe(false);
    expect(guard("explore", "Write", { file_path: "/repo/fakes/x.ts" }).blocked).toBe(true);
  });
});
