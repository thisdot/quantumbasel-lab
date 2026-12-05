// Repo guardrail: blocks changes an unattended agent must never make, tells the
// agent why, and records every block so the PR can show it.
// Runs before every edit and shell command (see .claude/settings.json).
import { appendFileSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const input = JSON.parse(await new Promise((ok) => {
  let s = "";
  process.stdin.on("data", (d) => (s += d)).on("end", () => ok(s || "{}"));
}));
const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const tool = input.tool_name ?? "";
const args = input.tool_input ?? {};

const protectedPaths = [
  ["fakes/", "fakes/ stands in for Stripe and Mailchimp. Fix the app, not the fakes."],
  ["trainer/", "trainer/ is not part of the app."],
  ["gates/", "gates/ holds the team's approval criteria. Agents don't change their own bar."],
  ["ci/", "ci/ is the check every change must pass. Agents don't change their own checks."],
  [".githooks/", ".githooks/ runs the checks on commit. Agents don't change their own checks."],
  [".claude/", ".claude/ holds the team's skills and guardrails. Change them in a reviewed PR, not mid-task."],
];
const blockedCommands = [
  [/\bgit\s+push\b/, "Pushing is the human's step. Commit locally; the reviewer pushes and merges."],
  [/--no-verify|\bgit\s+commit\b[^|;&]*\s-[a-zA-Z]*n/, "Commits run the checks. Skipping them is not allowed."],
  [/core\.hooksPath/, "The git hooks run the checks. Don't change where they live."],
  [/(^|[;&|(]\s*)(curl|wget|ssh|scp|nc)\b/, "This build runs with no network. Everything it needs is in the repo."],
  [/\brm\s+-[a-z]*r[a-z]*f?\s+(\/|~|\.\.?(\s|$))/, "Recursive delete of the repo or home is never part of a build."],
  [/\bnpm\s+(install|i|add|uninstall)\b|\bnpx\s+(-y|--yes)\b/, "Dependencies are fixed for this change. Use what's installed."],
];

function block(reason, target) {
  const dir = process.env.STINGER_LOG_DIR ?? join(root, "var", "stinger");
  try {
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "guardrail-blocks.jsonl"), JSON.stringify({ at: new Date().toISOString(), tool, target, reason }) + "\n");
  } catch {}
  process.stderr.write(`Blocked by repo guardrail: ${reason}\n`);
  process.exit(2);
}

if (tool === "Bash") {
  const cmd = String(args.command ?? "");
  for (const [re, reason] of blockedCommands) if (re.test(cmd)) block(reason, cmd.slice(0, 200));
} else {
  const file = String(args.file_path ?? args.notebook_path ?? "");
  if (file) {
    const rel = relative(root, resolve(root, file));
    if (rel.startsWith("..")) block("Edits stay inside the repo.", file);
    for (const [prefix, reason] of protectedPaths) if (rel === prefix.slice(0, -1) || rel.startsWith(prefix)) block(reason, rel);
  }
}
process.exit(0);
