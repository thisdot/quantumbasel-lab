/**
 * Git facts about the branch, and the revert check.
 *
 * The revert check runs in a throwaway copy of the branch head in a temp
 * folder, checked out through a temp index (`git read-tree` and
 * `git checkout-index`, which ignore export-ignore and keep symlinks): it
 * runs the CI checks and the tests, puts every non-test file the branch changed back to its
 * base version the same way, and runs the tests again. Nothing is written
 * inside the repo (not even .git, which sandboxes often protect); the check
 * records HEAD and `git status` before and after to prove the branch was
 * left as it was.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckRunner } from "./checks.js";
import type { CiResult } from "./inputs.js";
import type { TestRun } from "./tests.js";

export interface ChangedFile {
  /** A added, M modified, D deleted, R renamed (path is the new path). */
  status: string;
  path: string;
  /** For renames, the path on the base side. */
  fromPath?: string;
}

export interface BranchFacts {
  base: string;
  baseCommit: string;
  head: string;
  headCommit: string;
  changed: ChangedFile[];
  /** Uncommitted changes in the working tree; they are not part of the proof. */
  dirty: string[];
  /** Added lines in test files that skip or focus tests (.skip, .only, .todo, xit). */
  skippedOrFocused: string[];
  /** Test cases the branch removed (it/test lines deleted, test files deleted or renamed out of the suite). */
  removedTestLines: string[];
  /** Why the base was chosen, when it was not obvious (a stale or diverged local branch). */
  baseNote?: string;
}

export function git(cwd: string, args: string[], index?: string): string {
  return gitBytes(cwd, args, index).toString("utf8");
}

function gitBytes(cwd: string, args: string[], index?: string): Buffer {
  // A git hook exports GIT_DIR, GIT_INDEX_FILE and friends; they would point
  // these calls at the wrong repository or index, so only cwd decides (and
  // the temp index, when one is given).
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(DIR|INDEX_FILE|WORK_TREE|PREFIX|OBJECT_DIRECTORY)$/.test(key)));
  if (index) env.GIT_INDEX_FILE = index;
  // Paths come back as written, not quoted, so non-ASCII names match.
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
}

function exists(cwd: string, ref: string): boolean {
  try {
    git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

function isAncestor(cwd: string, older: string, newer: string): boolean {
  try {
    git(cwd, ["merge-base", "--is-ancestor", older, newer]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Picks the base ref. A local branch that is behind its upstream would move
 * the merge base back and pull other people's merged work into "this
 * branch's change", so the more recent of the two wins.
 */
export function chooseBase(cwd: string, base: string): { ref: string; note?: string } {
  const upstream = `origin/${base}`;
  const hasLocal = exists(cwd, base);
  const hasUpstream = !base.startsWith("origin/") && exists(cwd, upstream);
  if (hasLocal && hasUpstream) {
    const local = git(cwd, ["rev-parse", base]).trim();
    const remote = git(cwd, ["rev-parse", upstream]).trim();
    if (local === remote || isAncestor(cwd, remote, local)) return { ref: base };
    if (isAncestor(cwd, local, remote)) return { ref: upstream, note: `Local \`${base}\` is behind \`${upstream}\`, so \`${upstream}\` was used as the base.` };
    return { ref: base, note: `Local \`${base}\` and \`${upstream}\` have diverged; \`${base}\` was used as the base. Check the changed files are all this branch's.` };
  }
  if (hasLocal) return { ref: base };
  if (hasUpstream) return { ref: upstream };
  throw new Error(`Base branch "${base}" not found (also tried ${upstream}).`);
}

export function resolveBase(cwd: string, base: string): string {
  return chooseBase(cwd, base).ref;
}

/** `git diff --name-status -z`, read without quoting. */
export function parseNameStatus(output: string): ChangedFile[] {
  const parts = output.split("\0");
  const changed: ChangedFile[] = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    if (!status) continue;
    const code = status.charAt(0);
    if (code === "R" || code === "C") {
      const from = parts[i++]!;
      const to = parts[i++]!;
      changed.push(code === "R" ? { status: "R", path: to, fromPath: from } : { status: "A", path: to });
    } else {
      changed.push({ status: code, path: parts[i++]! });
    }
  }
  return changed;
}

/** Test code and its helpers: kept as they are at head when the change is reverted. */
export function isTestFile(path: string): boolean {
  return path.startsWith("test/") || isSuiteFile(path);
}

/** A file the test runner picks up (vitest runs *.test.ts and *.spec.ts). */
export function isSuiteFile(path: string): boolean {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
}

export function branchFacts(cwd: string, base: string): BranchFacts {
  const { ref: resolved, note: baseNote } = chooseBase(cwd, base);
  const baseCommit = git(cwd, ["merge-base", resolved, "HEAD"]).trim();
  const headCommit = git(cwd, ["rev-parse", "HEAD"]).trim();
  const head = git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();

  const changed = parseNameStatus(git(cwd, ["diff", "--name-status", "-z", "-M", baseCommit, headCommit]));

  const dirty = git(cwd, ["status", "--porcelain"]).split("\n").filter(Boolean);

  const skippedOrFocused: string[] = [];
  const removedTestLines: string[] = [];
  const testPaths = changed.filter((f) => isTestFile(f.path) || (f.fromPath && isTestFile(f.fromPath)));
  for (const file of testPaths) {
    if (file.status === "D") {
      removedTestLines.push(`${file.path} (file deleted)`);
      continue;
    }
    if (file.fromPath && isSuiteFile(file.fromPath) && !isSuiteFile(file.path)) {
      removedTestLines.push(`${file.fromPath} (renamed to ${file.path}, out of the test suite)`);
      continue;
    }
    const diff = git(cwd, ["diff", "-U0", baseCommit, headCommit, "--", ...(file.fromPath ? [file.fromPath] : []), file.path]);
    for (const line of diff.split("\n")) {
      if (line.startsWith("+") && !line.startsWith("+++") && /\b(it|test|describe)\.(skip|only|todo)\b|\bx(it|describe)\s*\(/.test(line)) {
        skippedOrFocused.push(`${file.path}: ${line.slice(1).trim()}`);
      }
      if (line.startsWith("-") && !line.startsWith("---") && /^\s*(it|test)(\.\w+)?\s*\(/.test(line.slice(1))) {
        removedTestLines.push(`${file.path}: ${line.slice(1).trim()}`);
      }
    }
  }

  return { base: resolved, baseCommit, head, headCommit, changed, dirty, skippedOrFocused, removedTestLines, baseNote };
}

export type TestRunner = (dir: string) => TestRun;

export interface RevertCheck {
  /** The branch's CI checks (other than the tests) at the branch head. */
  checks: CiResult;
  /** Tests at the branch head. */
  atHead: TestRun;
  /** Tests with every non-test change reverted. */
  reverted: TestRun;
  /** Files put back to their base version (or removed, if the branch added them). */
  revertedFiles: string[];
  /** HEAD and `git status` were identical before and after the check. */
  branchUnchanged: boolean;
}

/**
 * Runs the CI checks and the tests at the branch head, then the tests again
 * with the change reverted.
 * All commits on the branch are reverted together (base..head), so it does
 * not matter how many commits the change is spread over.
 */
export function revertCheck(cwd: string, facts: BranchFacts, runTests: TestRunner, runChecks: CheckRunner = () => ({ state: "missing" })): RevertCheck {
  const before = `${git(cwd, ["rev-parse", "HEAD"])}\n${git(cwd, ["status", "--porcelain"])}`;
  const dir = mkdtempSync(join(tmpdir(), "pr-proof-"));
  const tree = join(dir, "tree");
  try {
    mkdirSync(tree);
    // Check out through temp indexes, so .git is only read.
    const headIndex = join(dir, "head.index");
    git(cwd, ["read-tree", facts.headCommit], headIndex);
    git(cwd, ["checkout-index", "--all", `--prefix=${tree}/`], headIndex);
    const modules = join(cwd, "node_modules");
    if (existsSync(modules) && !existsSync(join(tree, "node_modules"))) symlinkSync(modules, join(tree, "node_modules"), "dir");

    const checks = runChecks(tree);
    const atHead = runTests(tree);

    const baseIndex = join(dir, "base.index");
    git(cwd, ["read-tree", facts.baseCommit], baseIndex);
    const putBack = (path: string) => {
      // Remove what is there first (a symlink is removed, not followed), then
      // let git write the base version, symlinks included.
      rmSync(join(tree, path), { force: true, recursive: true });
      git(cwd, ["checkout-index", "--force", `--prefix=${tree}/`, "--", path], baseIndex);
    };
    const revertedFiles: string[] = [];
    for (const file of facts.changed) {
      if (isTestFile(file.path)) continue;
      if (file.status === "A") {
        rmSync(join(tree, file.path), { force: true });
      } else if (file.status === "R") {
        rmSync(join(tree, file.path), { force: true });
        putBack(file.fromPath!);
      } else {
        putBack(file.path);
      }
      revertedFiles.push(file.path);
    }

    const reverted = revertedFiles.length > 0 ? runTests(tree) : atHead;
    const after = `${git(cwd, ["rev-parse", "HEAD"])}\n${git(cwd, ["status", "--porcelain"])}`;
    return { checks, atHead, reverted, revertedFiles, branchUnchanged: before === after };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
