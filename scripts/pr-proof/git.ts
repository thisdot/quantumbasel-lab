/**
 * Git facts about the branch, and the revert check.
 *
 * The revert check runs in a throwaway copy of the branch head, exported
 * with `git archive` into a temp folder: it runs the tests, puts every
 * non-test file the branch changed back to its base version, and runs the
 * tests again. Nothing is written inside the repo (not even .git, which
 * sandboxes often protect); the check records HEAD and `git status` before
 * and after to prove the branch was left as it was.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
  /** Test cases the branch removed (it/test lines deleted in test files). */
  removedTestLines: string[];
}

export function git(cwd: string, args: string[]): string {
  return gitBytes(cwd, args).toString("utf8");
}

function gitBytes(cwd: string, args: string[]): Buffer {
  // A git hook exports GIT_DIR, GIT_INDEX_FILE and friends; they would point
  // these calls at the wrong repository or index, so only cwd decides.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(DIR|INDEX_FILE|WORK_TREE|PREFIX|OBJECT_DIRECTORY)$/.test(key)));
  return execFileSync("git", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
}

export function resolveBase(cwd: string, base: string): string {
  for (const candidate of [base, `origin/${base}`]) {
    try {
      git(cwd, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
      return candidate;
    } catch {
      // try the next one
    }
  }
  throw new Error(`Base branch "${base}" not found (also tried origin/${base}).`);
}

export function isTestFile(path: string): boolean {
  return path.startsWith("test/") || /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
}

export function branchFacts(cwd: string, base: string): BranchFacts {
  const resolved = resolveBase(cwd, base);
  const baseCommit = git(cwd, ["merge-base", resolved, "HEAD"]).trim();
  const headCommit = git(cwd, ["rev-parse", "HEAD"]).trim();
  const head = git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();

  const changed: ChangedFile[] = git(cwd, ["diff", "--name-status", "-M", baseCommit, headCommit])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status, first, second] = line.split("\t");
      const code = (status ?? "M").charAt(0);
      return code === "R" ? { status: "R", path: second!, fromPath: first! } : { status: code, path: first! };
    });

  const dirty = git(cwd, ["status", "--porcelain"]).split("\n").filter(Boolean);

  const skippedOrFocused: string[] = [];
  const removedTestLines: string[] = [];
  const testPaths = changed.filter((f) => isTestFile(f.path) || (f.fromPath && isTestFile(f.fromPath)));
  for (const file of testPaths) {
    if (file.status === "D") {
      removedTestLines.push(`${file.path} (file deleted)`);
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

  return { base: resolved, baseCommit, head, headCommit, changed, dirty, skippedOrFocused, removedTestLines };
}

export type TestRunner = (dir: string) => TestRun;

export interface RevertCheck {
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
 * Runs the tests at the branch head and again with the change reverted.
 * All commits on the branch are reverted together (base..head), so it does
 * not matter how many commits the change is spread over.
 */
export function revertCheck(cwd: string, facts: BranchFacts, runTests: TestRunner): RevertCheck {
  const before = `${git(cwd, ["rev-parse", "HEAD"])}\n${git(cwd, ["status", "--porcelain"])}`;
  const dir = mkdtempSync(join(tmpdir(), "pr-proof-"));
  const tree = join(dir, "tree");
  try {
    mkdirSync(tree);
    const archive = join(dir, "head.tar");
    git(cwd, ["archive", "--format=tar", `--output=${archive}`, facts.headCommit]);
    execFileSync("tar", ["-xf", archive, "-C", tree], { stdio: ["ignore", "pipe", "pipe"] });
    rmSync(archive);
    const modules = join(cwd, "node_modules");
    if (existsSync(modules)) symlinkSync(modules, join(tree, "node_modules"), "dir");

    const atHead = runTests(tree);

    const putBack = (path: string) => {
      const target = join(tree, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, gitBytes(cwd, ["show", `${facts.baseCommit}:${path}`]));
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
    return { atHead, reverted, revertedFiles, branchUnchanged: before === after };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
