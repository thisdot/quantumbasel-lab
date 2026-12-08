#!/usr/bin/env node
/**
 * PreToolUse guard for the lights-out workflow's agents (.claude/agents/lights-out-*.md).
 * Instructions are only hints; this hook is what stops the call. Exit 2 blocks the
 * tool call and stderr tells the agent why. The gate script checks the branch's diff
 * for the same paths afterwards (scripts/lights-out/gate.ts, GUARDED), so a write
 * this heuristic misses still fails the run's gates.
 *
 *   node lights-out-guard.mjs gate     only `npm run -s gate -- ...`, nothing else
 *   node lights-out-guard.mjs build    no writes to guarded paths, no skipping hooks, no merging or pushing
 *   node lights-out-guard.mjs explore  build, and spec-blind: no reading intent/<ticket>/spec.md or plan.md
 */
import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Keep in step with GUARDED in scripts/lights-out/gate.ts.
const GUARDED = [
  "fakes/", "trainer/", "demo/", ".claude/", ".claude-plugin/", ".githooks/", ".github/", ".gitattributes", ".npmrc",
  ".mcp.json", "ci/", "gates/", "scripts/", "lab/", "CLAUDE.md", "CLAUDE.local.md", "CODEOWNERS", "package.json",
  "package-lock.json", "tsconfig.json", "vitest.config.ts",
];

const GATE_COMMAND = /^npm run -s gate -- [A-Za-z0-9 ._\/=-]+$/;
const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const READ_TOOLS = new Set(["Read", "Grep", "Glob"]);
/** Commands that only read, when they don't redirect output. */
const READERS = new Set(["cat", "head", "tail", "less", "grep", "rg", "ls", "find", "wc", "diff", "stat", "file", "echo", "printf", "jq", "sort", "uniq"]);
const GIT_READERS = new Set(["diff", "log", "show", "status", "ls-files", "ls-tree", "blame", "rev-parse", "merge-base", "branch"]);

export function guardedPath(path) {
  const p = path.replace(/^\.\//, "");
  if (/(^|\/)CLAUDE(\.local)?\.md$/.test(p)) return true;
  if (/^intent\/[^/]+\/intent\.md$/.test(p)) return true;
  return GUARDED.some((g) => (g.endsWith("/") ? p === g.slice(0, -1) || p.startsWith(g) : p === g));
}

const SPEC = /(^|\/)intent\/[^/]+\/(spec|plan)\.md$/;

function rel(root, path) {
  if (typeof path !== "string" || path === "") return "";
  const abs = isAbsolute(path) ? path : resolve(root, path);
  return relative(root, abs).split("\\").join("/");
}

/** Path-like words in a shell command, relative to the repo. */
function words(command) {
  return command.split(/[\s;&|<>()`"'=]+/).filter(Boolean);
}

/** Commands that can change a whole folder named on its own (rm -rf lab). */
const FOLDER_WRITERS = new Set(["rm", "rmdir", "mv", "cp", "ln", "chmod", "chown", "touch", "git", "find", "rsync"]);

function mentionsGuarded(segment, root) {
  const cmd = segment.trim().split(/\s+/)[0] ?? "";
  return words(segment).some((w) => {
    const r = rel(root, w);
    if (r.startsWith("..") || !guardedPath(r)) return false;
    // A bare folder name ("lab", "ci") is often just a word, for example a variable in
    // a heredoc; count it only after a command that acts on folders. Paths ("lab/x") always count.
    const bareFolder = !w.includes("/") && GUARDED.includes(`${r}/`);
    return !bareFolder || FOLDER_WRITERS.has(cmd);
  });
}

function isReadOnly(segment) {
  if (/(^|[^0-9&])>{1,2}(?!&)/.test(segment.replace(/2>&1|>\s*\/dev\/null/g, ""))) return false;
  if (/\bsed\b.*\s-i/.test(segment) || /\bperl\b.*\s-i/.test(segment)) return false;
  const [cmd, sub] = segment.trim().split(/\s+/);
  if (cmd === "git") return GIT_READERS.has(sub ?? "");
  if (cmd === "sed") return true; // without -i (checked above)
  // The repo's own commands (npm run ci, npm test, vitest, tsc) write no guarded file.
  if (cmd === "npm" && (sub === "run" || sub === "test")) return true;
  if (cmd === "npx" && (sub === "vitest" || sub === "tsc")) return true;
  return READERS.has(cmd ?? "");
}

export function check(mode, toolName, input, root) {
  if (mode === "gate") {
    if (toolName !== "Bash") return `Only the gate command may run here, not ${toolName}.`;
    const command = String(input.command ?? "").trim();
    return GATE_COMMAND.test(command) ? undefined : "Run only the exact `npm run -s gate -- ...` command you were given, with nothing added.";
  }

  if (WRITE_TOOLS.has(toolName)) {
    const p = rel(root, input.file_path ?? input.notebook_path);
    if (p && !p.startsWith("..") && guardedPath(p)) return `${p} is guarded in a lights-out run (the stand-ins, trainer material, the reviewed intent, the workflow and its guardrails). Change something else, or stop and say why the change is needed.`;
  }

  if (mode === "explore" && READ_TOOLS.has(toolName)) {
    const p = rel(root, input.file_path ?? input.path ?? input.pattern ?? "");
    const pattern = String(input.pattern ?? "") + String(input.glob ?? "");
    if (SPEC.test(p) || /(spec|plan)\.md/.test(pattern)) return "Exploration is spec-blind: start from the intent, the ticket and the docs, not the spec.";
  }

  if (toolName === "Bash") {
    const command = String(input.command ?? "");
    if (/--no-verify\b/.test(command) || /\bgit\b[^;&|]*\bcommit\b[^;&|]*\s-[a-mo-zA-Z]*n[a-zA-Z]*\b/.test(command)) return "Git hooks run the CI checks; a lights-out run never skips them.";
    if (/core\.hooksPath|\bHUSKY=0\b/.test(command)) return "A lights-out run doesn't change where git hooks come from.";
    if (/\bgit\s+(push|merge|rebase|reset\s+--hard|switch|checkout\s+(-b\s+)?[^-\s][^\s]*\s*$)/.test(command)) return "Stay on the run's branch: no switching branches, merging, rebasing, resetting or pushing. The human merges.";
    if (/\bgh\s/.test(command)) return "A lights-out run doesn't open or merge PRs; it leaves the branch and the PR Markdown.";
    if (/\bnpm\s+(install|i|add|uninstall|remove|rm|update|up)\b/.test(command)) return "No new or changed dependencies in a lights-out run (package.json is guarded).";
    if (mode === "explore" && /(^|[\s/])(spec|plan)\.md\b/.test(command)) return "Exploration is spec-blind: start from the intent, the ticket and the docs, not the spec.";
    for (const segment of command.split(/&&|\|\||[;|\n]/)) {
      if (mentionsGuarded(segment, root) && !isReadOnly(segment)) return `This command touches a guarded path (${segment.trim().slice(0, 120)}). A lights-out run doesn't change the stand-ins, trainer material, the reviewed intent, the workflow or its guardrails.`;
    }
  }
  return undefined;
}

function main() {
  const mode = process.argv[2] ?? "build";
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.stderr.write("lights-out guard: could not read the tool call\n");
    return 2;
  }
  const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const reason = check(mode, input.tool_name, input.tool_input ?? {}, root);
  if (reason) {
    process.stderr.write(`${reason}\n`);
    return 2;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main();
