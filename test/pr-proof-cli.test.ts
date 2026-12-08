import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ciAtHead, runCiChecks } from "../scripts/pr-proof/checks.js";
import { branchFacts, git, resolveBase } from "../scripts/pr-proof/git.js";
import type { CiResult } from "../scripts/pr-proof/inputs.js";
import { findSpec, parseArgs, writeProof } from "../scripts/pr-proof/main.js";
import { outcome, parseVitestJson, runVitest, type TestRun } from "../scripts/pr-proof/tests.js";

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pr-proof-cli-"));
  dirs.push(dir);
  return dir;
}

function writeIn(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function commitAll(root: string, message: string): void {
  git(root, ["add", "-A"]);
  git(root, ["-c", "user.name=lab", "-c", "user.email=lab@example.com", "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", message]);
}

/** A repo with a main branch and a work branch that adds a feature, its spec and a test. */
function exampleRepo(): string {
  const repo = tempDir();
  git(repo, ["init", "-q", "-b", "main"]);
  writeIn(repo, ".gitignore", "var/\nci/last-run.json\n");
  writeIn(repo, "src/feature.txt", "old");
  writeIn(repo, "test/old.test.ts", "it('keeps working', () => {});\nit('AC1: old test elsewhere', () => {});\n");
  commitAll(repo, "base");
  git(repo, ["checkout", "-q", "-b", "work"]);
  writeIn(repo, "intent/ENG-7/spec.md", "# Spec\n## Acceptance criteria\n1. The feature is new.\n2. Old behaviour still works.\n3. Nobody has proved this.\n");
  writeIn(repo, "src/feature.txt", "new");
  writeIn(repo, "test/feature.test.ts", "it.skip('later', () => {});\n");
  writeIn(repo, "test/old.test.ts", "it('keeps working', () => {});\n");
  commitAll(repo, "feature");
  return repo;
}

/** Stand-in runner: the feature test passes only with the change; the old test always passes. */
const runner = (dir: string): TestRun => {
  const isNew = readFileSync(join(dir, "src/feature.txt"), "utf8") === "new";
  return {
    ran: true,
    failedFiles: [],
    tests: [
      { file: "test/feature.test.ts", name: "feature > AC1: is new", status: isNew ? "passed" : "failed" },
      { file: "test/old.test.ts", name: "old > keeps working", status: "passed" },
      { file: "test/other.test.ts", name: "other > AC3: another ticket's test", status: "passed" },
    ],
  };
};

describe("pr-proof command line", () => {
  it("reads long flags, repeated flags and --flag=value", () => {
    expect(parseArgs(["--ticket", "ENG-1", "--scenario", "a", "--scenario=b", "--exploration", "x", "--risk=r.json", "--gate-history", "g.json", "--map", "m.json", "--out", "o.md", "--base", "dev", "--spec", "s.md", "--require-proof"])).toEqual({
      ticket: "ENG-1",
      spec: "s.md",
      base: "dev",
      risk: "r.json",
      gateHistory: "g.json",
      map: "m.json",
      scenarios: ["a", "b"],
      explorations: ["x"],
      out: "o.md",
      requireProof: true,
      help: false,
    });
  });

  it("refuses unknown flags, missing values and a missing ticket", () => {
    expect(() => parseArgs(["--ticket"])).toThrow("--ticket needs a value");
    expect(() => parseArgs(["--ticket", "--risk"])).toThrow("--ticket needs a value");
    expect(() => parseArgs(["--ticket", "A", "--fast"])).toThrow("Unknown option --fast");
    expect(() => parseArgs([])).toThrow("--ticket or --spec is required");
    expect(parseArgs(["--help"]).help).toBe(true);
  });

  it("prints usage for --help and fails cleanly on a missing spec or base", () => {
    const repo = exampleRepo();
    expect(writeProof(parseArgs(["--help"]), repo, runner)).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("Usage: npm run pr-proof") });
    expect(writeProof(parseArgs(["--ticket", "ENG-404"]), repo, runner)).toMatchObject({ exitCode: 2, stderr: "Spec not found: intent/ENG-404/spec.md\n" });
    expect(writeProof(parseArgs(["--ticket", "ENG-7", "--base", "nope"]), repo, runner)).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('Base branch "nope" not found') });
  });

  it("finds the spec folder whatever the ticket's case", () => {
    const repo = exampleRepo();
    expect(findSpec(repo, "eng-7")).toBe("intent/ENG-7/spec.md");
    expect(findSpec(repo, "ENG-8")).toBe("intent/ENG-8/spec.md");
  });

  it("cites the exploration record next to the intent by default", () => {
    const repo = exampleRepo();
    writeIn(repo, "intent/ENG-7/exploration.md", "# Exploration\n- find: dup webhook\n");
    const result = writeProof(parseArgs(["--ticket", "ENG-7"]), repo, runner);
    expect(result.report!.explorations).toMatchObject([{ path: "intent/ENG-7/exploration.md", exists: true }]);
    expect(readFileSync(join(repo, "var/pr-proof/ENG-7/pr.md"), "utf8")).toContain("- **Exploration** `intent/ENG-7/exploration.md`: exploration.md 2 lines.");
  });

  it("writes the PR and its evidence from a branch, citing the risk, map, CI and records it was given", () => {
    const repo = exampleRepo();
    writeIn(repo, "var/assess/work/risk.json", JSON.stringify({ schemaVersion: 1, status: "rated", tier: "Low", reasons: [] }));
    writeIn(repo, "var/pr-proof/ENG-7/proof-map.json", JSON.stringify({ criteria: { AC2: { tests: ["keeps working"] } }, openFinds: ["dup webhook"] }));
    writeIn(repo, "var/black-friday/alerts.jsonl", '{"alert":"x"}\n');
    writeIn(repo, "var/black-friday/mailchimp.calls.jsonl", '{"status":429}\n{"status":200}\n');
    writeIn(repo, "var/gates.json", JSON.stringify([{ stage: "verify", attempts: 2, status: "pass" }]));
    // A CI record left in the working tree is ignored: the writer runs the checks itself at head.
    writeIn(repo, "ci/last-run.json", JSON.stringify({ status: "fail", commit: "0000000", steps: [{ step: "test", status: "fail" }] }));
    const checksSeen: string[] = [];
    const checks = (dir: string): CiResult => {
      checksSeen.push(readFileSync(join(dir, "src/feature.txt"), "utf8"));
      return { state: "read", status: "pass", commit: "", steps: [{ step: "fakes-unchanged", status: "pass" }, { step: "typecheck", status: "pass" }] };
    };

    const result = writeProof(parseArgs(["--ticket", "ENG-7", "--scenario", "black-friday", "--exploration", "var/explore", "--gate-history", "var/gates.json", "--require-proof"]), repo, runner, checks);

    expect(result.exitCode).toBe(1); // AC2 and AC3 are not proven
    expect(result.stdout).toBe('Wrote var/pr-proof/ENG-7/pr.md: 1 of 3 criteria proven by a test, 7 item(s) under "Look here".\n');
    const md = readFileSync(join(repo, "var/pr-proof/ENG-7/pr.md"), "utf8");
    expect(md).toContain("**Risk:** **Low** (from `var/assess/work/risk.json`)");
    expect(md).toContain("| AC1 | The feature is new. | ✅ Proven | `test/feature.test.ts > feature > AC1: is new`: passes, fails when reverted |");
    expect(md).toContain("| AC2 | Old behaviour still works. | ❌ Not proven |");
    expect(md).toContain("| AC3 | Nobody has proved this. | ❌ Unproven | none |");
    expect(md).toContain("- **Scenario** `var/black-friday`: alerts.jsonl 1 lines; mailchimp.calls.jsonl 2 lines (1× 429).");
    expect(md).toContain("- **Exploration** `var/explore`: **missing**.");
    expect(checksSeen).toEqual(["new"]); // run once, on the branch head
    expect(md).toContain(`- **CI:** **pass** at \`${git(repo, ["rev-parse", "--short=7", "HEAD"]).trim()}\` (the branch head, run by the proof writer): fakes-unchanged pass, typecheck pass, test pass.`);
    expect(md).toContain("| verify | 2 | pass |");
    expect(md).toContain("- dup webhook");
    expect(result.report!.lookHere).toEqual([
      "Gate **verify** needed 1 retry.",
      "Adds a skipped or focused test: `test/feature.test.ts: it.skip('later', () => {});`.",
      "Removes or rewrites tests: `test/old.test.ts: it('AC1: old test elsewhere', () => {});`.",
      "**AC2**: its test(s) also pass with the change reverted, so they do not prove it.",
      "**AC3** has no proof.",
      "Record `var/explore` was given but does not exist.",
      "1 exploration find(s) left open (see below).",
    ]);
    // The test in an unchanged file named AC3 is not linked to this ticket's AC3.
    expect(result.report!.criteria[2]!.tests).toEqual([]);
    const evidence = JSON.parse(readFileSync(join(repo, "var/pr-proof/ENG-7/evidence.json"), "utf8"));
    expect(evidence.criteria.map((c: { status: string }) => c.status)).toEqual(["proven", "passes-without-change", "unproven"]);
  });

  it("finds the base on origin when there is no local branch", () => {
    const repo = exampleRepo();
    git(repo, ["update-ref", "refs/remotes/origin/trunk", "main"]);
    expect(resolveBase(repo, "trunk")).toBe("origin/trunk");
    expect(branchFacts(repo, "trunk").base).toBe("origin/trunk");
  });
});

describe("pr-proof as a command", () => {
  const cli = (args: string[], cwd = process.cwd()) =>
    // The same way `npm run pr-proof` starts it (node --import tsx, which needs no IPC pipe).
    spawnSync(process.execPath, ["--import", pathToFileURL(resolve("node_modules/tsx/dist/esm/index.mjs")).href, resolve("scripts/pr-proof/main.ts"), ...args], { cwd, encoding: "utf8" });

  it("prints usage with --help and exits 2 on a bad flag", () => {
    expect(cli(["--help"])).toMatchObject({ status: 0, stdout: expect.stringContaining("--require-proof") });
    expect(cli(["--fast"])).toMatchObject({ status: 2, stderr: expect.stringContaining("Unknown option --fast") });
  }, 30_000);

  it("prints what it wrote and its progress", () => {
    const repo = exampleRepo();
    symlinkSync(resolve("node_modules"), join(repo, "node_modules"), "dir");
    writeIn(repo, ".gitignore", "var/\nci/last-run.json\nnode_modules\n");
    const result = cli(["--ticket", "ENG-7", "--risk", "var/none.json"], repo);
    // The example's test files don't import vitest, so they fail to load and the PR says so.
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("pr-proof: 3 criteria, 4 changed files");
    expect(result.stdout).toContain("Wrote var/pr-proof/ENG-7/pr.md");
    expect(readFileSync(join(repo, "var/pr-proof/ENG-7/pr.md"), "utf8")).toContain("**Tests at head:** 0 passed, 0 failed, 2 file(s) failed to load");
  }, 60_000);
});

describe("pr-proof CI checks at the branch head", () => {
  it("runs the branch's own ci/run.sh without its test step and reads the record it wrote", () => {
    const dir = tempDir();
    writeIn(dir, "ci/run.sh", readFileSync(resolve("ci/run.sh"), "utf8"));
    writeIn(dir, "ci/check-fakes.sh", "exit 0\n");
    writeIn(dir, "tsconfig.json", '{ "compilerOptions": { "noEmit": true, "strict": true }, "files": ["a.ts"] }\n');
    writeIn(dir, "a.ts", "export const a: number = 1;\n");
    symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "dir");
    const ci = runCiChecks(dir);
    expect(ci).toMatchObject({ state: "read", status: "pass", steps: [{ step: "fakes-unchanged", status: "pass" }, { step: "typecheck", status: "pass" }] });
    expect(JSON.parse(readFileSync(join(dir, "ci/last-run.json"), "utf8"))).toMatchObject({ commit: "none", tree: "" });
  }, 30_000);

  it("says so when the branch head has no ci/run.sh, and folds the head test run in as the test step", () => {
    expect(runCiChecks(tempDir())).toEqual({ state: "missing" });
    const checks: CiResult = { state: "read", status: "pass", commit: "none", startedAt: "t", steps: [{ step: "typecheck", status: "pass" }, { step: "test", status: "pass" }] };
    const passing: TestRun = { ran: true, failedFiles: [], tests: [{ file: "a", name: "a", status: "passed" }] };
    expect(ciAtHead(checks, passing, "abcdef1234")).toEqual({ state: "read", status: "pass", commit: "abcdef1", startedAt: "t", steps: [{ step: "typecheck", status: "pass" }, { step: "test", status: "pass" }] });
    expect(ciAtHead(checks, { ...passing, failedFiles: ["b"] }, "abcdef1234")).toMatchObject({ status: "fail", steps: [{ step: "typecheck" }, { step: "test", status: "fail" }] });
    expect(ciAtHead({ state: "missing" }, passing, "abcdef1234")).toEqual({ state: "missing" });
  });
});

describe("pr-proof test runs", () => {
  it("reads vitest's JSON report, including a file that failed to load", () => {
    const root = "/work/tree";
    const json = JSON.stringify({
      testResults: [
        { name: "/work/tree/test/a.test.ts", status: "passed", assertionResults: [{ ancestorTitles: ["a"], title: "works", status: "passed" }, { ancestorTitles: [], title: "later", status: "pending" }] },
        { name: "/private/work/tree/test/b.test.ts", status: "failed", assertionResults: [] },
        { name: "/elsewhere/c.test.ts", status: "passed", assertionResults: [{ title: "x", status: "failed" }] },
      ],
    });
    const run = parseVitestJson(json, root);
    expect(run).toEqual({
      ran: true,
      failedFiles: ["test/b.test.ts"],
      tests: [
        { file: "test/a.test.ts", name: "a > works", status: "passed" },
        { file: "test/a.test.ts", name: "later", status: "skipped" },
        { file: "/elsewhere/c.test.ts", name: "x", status: "failed" },
      ],
    });
    expect(outcome(run, { file: "test/a.test.ts", name: "a > works", status: "passed" })).toBe("passed");
    expect(outcome(run, { file: "test/b.test.ts", name: "b > gone", status: "passed" })).toBe("failed to load");
    expect(outcome(run, { file: "test/z.test.ts", name: "z", status: "passed" })).toBe("missing");
  });

  it("runs the real vitest in a folder and reports each test", () => {
    const dir = tempDir();
    symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "dir");
    writeIn(dir, "vitest.config.ts", 'export default { test: { include: ["test/**/*.test.ts"] } };\n');
    writeIn(dir, "test/x.test.ts", 'import { it, expect } from "vitest";\nit("AC1: passes", () => expect(1).toBe(1));\nit("fails", () => expect(1).toBe(2));\n');
    writeIn(dir, "test/broken.test.ts", 'import "./missing.js";\n');
    const run = runVitest(dir);
    expect(run.ran).toBe(true);
    expect(run.tests).toEqual([
      { file: "test/x.test.ts", name: "AC1: passes", status: "passed" },
      { file: "test/x.test.ts", name: "fails", status: "failed" },
    ]);
    expect(run.failedFiles).toEqual(["test/broken.test.ts"]);
  }, 30_000);

  it("says when vitest could not run at all", () => {
    const dir = tempDir(); // no node_modules, so npx cannot find vitest offline
    writeIn(dir, "package.json", '{"name":"empty","private":true}');
    const run = runVitest(join(dir, "does-not-exist"));
    expect(run.ran).toBe(false);
    expect(run.error).toBeTruthy();
  });
});
