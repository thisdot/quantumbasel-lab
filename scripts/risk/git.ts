/**
 * Reads what a branch changed, from git, without changing anything.
 */
import { execFileSync } from "node:child_process";
import type { ChangeStatus, FileChange } from "./rate.js";

export class GitError extends Error {}

function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new GitError(`git ${args.join(" ")} failed${stderr ? `: ${stderr}` : ""}`);
  }
}

/**
 * The commit a ref points to; throws GitError if it doesn't exist. A branch
 * name wins over a tag of the same name (git would pick the tag), so a branch
 * can't tag its own commit "main" and be rated against itself.
 */
export function resolveCommit(cwd: string, ref: string): string {
  for (const candidate of [`refs/heads/${ref}`, `refs/remotes/${ref}`]) {
    try {
      return git(cwd, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]).trim();
    } catch {
      // not a branch by that name; try the next
    }
  }
  return git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).trim();
}

/** The repository's top folder, so paths mean the same whatever folder the command runs from. */
export function topLevel(cwd: string): string {
  return git(cwd, ["rev-parse", "--show-toplevel"]).trim();
}

export function mergeBase(cwd: string, base: string, head: string): string {
  return git(cwd, ["merge-base", base, head]).trim();
}

/** A file's contents at a commit, or undefined if it doesn't exist there. */
export function readAtCommit(cwd: string, commit: string, path: string): string | undefined {
  try {
    return execFileSync("git", ["show", `${commit}:${path}`], {
      cwd,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
}

function changedLines(cwd: string, from: string, to: string, paths: string[]): { added: string[]; removed: string[] } {
  // Paths are literal names, not pathspecs: a file called src/[id].ts must not pull in src/i.ts.
  const diff = git(cwd, ["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--unified=0", "-M", from, to, "--", ...paths]);
  const added: string[] = [];
  const removed: string[] = [];
  // Headers (diff --git, index, ---, +++) come before each file's first hunk;
  // only lines inside hunks are changes, so "+++ text" in a hunk is a real added line.
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (!inHunk) continue;
    else if (line.startsWith("+")) added.push(line.slice(1));
    else if (line.startsWith("-")) removed.push(line.slice(1));
  }
  return { added, removed };
}

/** Every file that differs between two commits, with its changed lines. */
export function listChanges(cwd: string, from: string, to: string): FileChange[] {
  const out = git(cwd, ["diff", "--no-color", "--no-ext-diff", "--name-status", "-z", "-M", from, to]);
  const parts = out.split("\0").filter((p) => p !== "");
  const changes: FileChange[] = [];
  for (let i = 0; i < parts.length; ) {
    const code = parts[i++]!;
    const letter = code[0];
    let change: Omit<FileChange, "addedLines" | "removedLines">;
    if (letter === "R") {
      // -M asks for renames only (no copies), so R is the only two-path status.
      const oldPath = parts[i++]!;
      const path = parts[i++]!;
      change = { path, oldPath, status: "R" };
    } else {
      const path = parts[i++]!;
      const status: ChangeStatus = letter === "A" ? "A" : letter === "D" ? "D" : "M";
      change = { path, status };
    }
    const { added, removed } = changedLines(cwd, from, to, [change.path, ...(change.oldPath ? [change.oldPath] : [])]);
    const full: FileChange = { ...change, addedLines: added, removedLines: removed };
    if (change.path.endsWith(".json") || change.oldPath?.endsWith(".json")) {
      full.before = readAtCommit(cwd, from, change.oldPath ?? change.path);
      full.after = readAtCommit(cwd, to, change.path);
    }
    changes.push(full);
  }
  return changes;
}
