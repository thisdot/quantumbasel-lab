import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { idPattern, parseCriteria } from "../scripts/pr-proof/criteria.js";
import { branchFacts, git, revertCheck, type RevertCheck } from "../scripts/pr-proof/git.js";
import {
  gatePassed,
  normaliseGates,
  normaliseProofMap,
  normaliseRisk,
  readCi,
  readGateHistory,
  readProofMap,
  readRisk,
  summariseRecord,
  type ProofMap,
  type RecordSummary,
} from "../scripts/pr-proof/inputs.js";
import { findTest, lookHere, proveCriteria, renderMarkdown, type Report } from "../scripts/pr-proof/report.js";
import type { TestRun } from "../scripts/pr-proof/tests.js";

describe("pr-proof: reading acceptance criteria", () => {
  it("takes numbered items under an acceptance heading and keeps their numbers", () => {
    const spec = "# Spec\n## Requirements\n1. not this\n## Acceptance criteria\n1. Suppresses, never deletes.\n2. Ignores duplicate webhooks\n   from Stripe.\n   - including redeliveries\n## Open questions\n- none\n";
    expect(parseCriteria(spec)).toEqual([
      { id: "AC1", text: "Suppresses, never deletes." },
      { id: "AC2", text: "Ignores duplicate webhooks from Stripe.; including redeliveries" },
    ]);
  });

  it("keeps explicit ids like **AC-3:** and numbers plain bullets by position", () => {
    const spec = "### Acceptance\n- **AC-3:** retries on 429\n- alerts past 5% failures\n";
    expect(parseCriteria(spec).map((c) => c.id)).toEqual(["AC3", "AC2"]);
  });

  it("reads criteria from a table", () => {
    const spec = "## Acceptance criteria\n| # | Criterion |\n| --- | --- |\n| AC1 | Retries on 429 |\n| 2 | Alerts on-call |\n";
    expect(parseCriteria(spec)).toEqual([
      { id: "AC1", text: "Retries on 429" },
      { id: "AC2", text: "Alerts on-call" },
    ]);
  });

  it("falls back to lines tagged with an id when there is no acceptance heading", () => {
    expect(parseCriteria("# Spec\n- AC1: retries on 429\nAC2. alerts on-call\nprose\n")).toEqual([
      { id: "AC1", text: "retries on 429" },
      { id: "AC2", text: "alerts on-call" },
    ]);
  });

  it("finds nothing when the spec has no criteria", () => {
    expect(parseCriteria("# Spec\nJust prose.\n")).toEqual([]);
  });
});

describe("pr-proof: inputs from other stages", () => {
  it("reads a risk tier in several shapes and refuses one without a valid tier", () => {
    const a = normaliseRisk({ tier: "HIGH", reasons: [{ reason: "touches CI", files: ["ci/run.sh"] }, "and hooks"] }, "risk.json");
    expect(a).toMatchObject({ state: "assessed", tier: "High", reasons: [{ reason: "touches CI", files: ["ci/run.sh"] }, { reason: "and hooks", files: [] }] });
    expect(normaliseRisk({ risk: { level: "low", findings: [{ rule: "small", paths: "src/a.ts" }] } }, "r")).toMatchObject({
      tier: "Low",
      reasons: [{ reason: "small", files: ["src/a.ts"] }],
    });
    expect(normaliseRisk({ tier: "probably fine" }, "r").state).toBe("unreadable");
  });

  it("reads the assess stage's output (schema version 1), including a pending judgment and an error", () => {
    const assessed = normaliseRisk(
      {
        schemaVersion: 1,
        status: "rated",
        tier: "Medium",
        ruleTier: "Medium",
        judgment: "pending",
        branch: { ref: "eng-118", commit: "abcdef1bbbb" },
        reasons: [{ source: "rule", rule: "vendor-calls", tier: "Medium", reason: "Changes how the app calls Mailchimp.", files: ["src/sync/customer-sync.ts"] }],
        undecided: ["src/sync/unsubscribe.ts"],
      },
      "var/assess/eng-118/risk.json",
    );
    expect(assessed).toMatchObject({
      state: "assessed",
      tier: "Medium",
      judgment: "pending",
      undecided: ["src/sync/unsubscribe.ts"],
      commit: "abcdef1bbbb",
      reasons: [{ tier: "Medium", source: "rule", files: ["src/sync/customer-sync.ts"] }],
    });
    expect(normaliseRisk({ schemaVersion: 2, status: "rated", tier: "Low" }, "r")).toMatchObject({ state: "unreadable" });
    expect(normaliseRisk({ schemaVersion: 1, status: "error", error: "rules missing on main" }, "r")).toEqual({
      state: "unreadable",
      source: "r",
      error: "the assessment could not rate the branch: rules missing on main",
    });
  });

  it("counts gate retries from attempts or retries", () => {
    expect(normaliseGates({ stages: [{ stage: "verify", retries: 2, status: "pass" }] })).toEqual([{ stage: "verify", attempts: 3, status: "pass", detail: undefined }]);
    expect(normaliseGates({ implement: { attempts: [1, 2], result: "failed", reason: "tests red" } })).toEqual([
      { stage: "implement", attempts: 2, status: "failed", detail: "tests red" },
    ]);
  });

  it("reads a proof map as an object or a list, normalising ids", () => {
    expect(normaliseProofMap([{ criterion: "ac-02", tests: "t", evidence: ["var/x"] }]).criteria).toEqual({ AC2: { tests: ["t"], records: ["var/x"], note: undefined } });
  });
});

const run = (tests: Array<[string, string, "passed" | "failed"]>, failedFiles: string[] = []): TestRun => ({
  ran: true,
  tests: tests.map(([file, name, status]) => ({ file, name, status })),
  failedFiles,
});

const noRecords = (path: string): RecordSummary => ({ path, exists: path.startsWith("var/real"), files: [] });

describe("pr-proof: deciding what proves a criterion", () => {
  const criteria = parseCriteria("## Acceptance\n1. a\n2. b\n3. c\n4. d\n5. e\n");
  const check: RevertCheck = {
    checks: { state: "missing" },
    atHead: run([
      ["test/x.test.ts", "x > AC1: new behaviour", "passed"],
      ["test/x.test.ts", "x > old behaviour", "passed"],
      ["test/y.test.ts", "y > broken", "failed"],
    ]),
    reverted: run([
      ["test/x.test.ts", "x > AC1: new behaviour", "failed"],
      ["test/x.test.ts", "x > old behaviour", "passed"],
      ["test/y.test.ts", "y > broken", "failed"],
    ]),
    revertedFiles: ["src/a.ts"],
    branchUnchanged: true,
  };
  const map: ProofMap = {
    criteria: {
      AC2: { tests: ["old behaviour"], records: [] },
      AC3: { tests: [], records: ["var/real/alerts.jsonl"] },
      AC4: { tests: ["y > broken", "no such test"], records: ["var/gone"] },
      AC5: { tests: [], records: [], note: "the agent says it works" },
    },
    openFinds: [],
  };
  const proofs = proveCriteria(criteria, check, map, noRecords);

  it("counts a test only if it passes at head and fails when the change is reverted", () => {
    expect(proofs.map((p) => [p.criterion.id, p.status])).toEqual([
      ["AC1", "proven"],
      ["AC2", "passes-without-change"],
      ["AC3", "record-only"],
      ["AC4", "failing"],
      ["AC5", "unproven"],
    ]);
  });

  it("never lets a note or missing evidence pass as proof, and says so under Look here", () => {
    expect(proofs[3]!.missing).toEqual(['test "no such test"', "record var/gone"]);
    const items = lookHere(baseReport(proofs, check));
    expect(items).toContain("**AC5** has no proof (only a note, which is not proof).");
    expect(items).toContain("**AC2**: its test(s) also pass with the change reverted, so they do not prove it.");
    expect(items.some((i) => i.includes("AC4** cites evidence that does not exist"))).toBe(true);
    expect(items.some((i) => i.startsWith("1 test(s) fail at the branch head"))).toBe(true);
  });

  it("flags guarded files, gate retries, a missing risk tier and failed CI checks at head", () => {
    const report = baseReport(proofs, check);
    report.facts.changed.push({ status: "M", path: "ci/run.sh" }, { status: "M", path: ".claude/settings.json" });
    report.gates = { state: "read", source: "g", gates: [{ stage: "verify", attempts: 3, status: "pass" }] };
    report.risk = { state: "missing" };
    report.ci = { state: "read", status: "fail", commit: "abcdef1", steps: [{ step: "fakes-unchanged", status: "pass" }, { step: "typecheck", status: "fail" }] };
    let items = lookHere(report);
    expect(items).toContain("Touches guarded or config files: `ci/run.sh`, `.claude/settings.json`.");
    expect(items).toContain("Gate **verify** needed 2 retries.");
    expect(items).toContain("Risk tier not assessed: no risk file was given or it does not exist.");
    expect(items).toContain("CI failed at the branch head: typecheck.");
    report.gates = { state: "read", source: "g", gates: [{ stage: "implement", attempts: 2, status: "pass", detail: "ran 2 times, passed each time" }, { stage: "prove", attempts: 1, status: "this report" }] };
    expect(lookHere(report).filter((i) => i.startsWith("Gate"))).toEqual([]);
    report.gates = { state: "read", source: "g", gates: [{ stage: "verify", attempts: 3, status: "pass" }] };

    report.risk = { state: "assessed", tier: "Low", reasons: [], source: "r", judgment: "pending", undecided: ["src/b.ts"], commit: "9999999" };
    items = lookHere(report);
    expect(items).toContain("Risk tier is a lower bound: no judgment yet for `src/b.ts`.");
    expect(items).toContain("Risk was assessed at `9999999`, not the branch head `abcdef1`.");
  });

  it("writes one table row per criterion and states the risk tier", () => {
    const report = baseReport(proofs, check);
    report.risk = { state: "assessed", tier: "High", reasons: [{ reason: "touches CI", files: ["ci/run.sh"] }], source: "risk.json" };
    const md = renderMarkdown({ ...report, lookHere: lookHere(report) });
    expect(md).toContain("**Risk:** **High**");
    expect(md).toContain("- touches CI (`ci/run.sh`)");
    expect(md).toContain("**Criteria:** 1 of 5 proven by a test that fails when the change is reverted, 1 on record only, **3 not proven**.");
    expect(md.split("\n").filter((l) => /^\| AC\d/.test(l))).toHaveLength(5);
  });
});

function baseReport(criteria: ReturnType<typeof proveCriteria>, check: RevertCheck): Omit<Report, "lookHere"> {
  return {
    ticket: "ENG-1",
    specPath: "intent/ENG-1/spec.md",
    criteria,
    facts: { base: "main", baseCommit: "1234567aaaa", head: "work", headCommit: "abcdef1bbbb", changed: [], dirty: [], skippedOrFocused: [], removedTestLines: [] },
    check,
    risk: { state: "assessed", tier: "Low", reasons: [], source: "r" },
    gates: { state: "missing" },
    ci: { state: "read", status: "pass", commit: "abcdef1", steps: [] },
    scenarios: [],
    explorations: [],
    openFinds: [],
  };
}

describe("pr-proof: the revert check", () => {
  let repo: string | undefined;
  afterEach(() => {
    if (repo) rmSync(repo, { recursive: true, force: true });
  });

  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(repo!, path)), { recursive: true });
    writeFileSync(join(repo!, path), text);
  };
  const commit = (message: string) => {
    git(repo!, ["add", "-A"]);
    git(repo!, ["-c", "user.name=lab", "-c", "user.email=lab@example.com", "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", message]);
  };

  it("reverts every non-test change across all commits, and leaves the branch as it was", () => {
    repo = mkdtempSync(join(tmpdir(), "pr-proof-test-"));
    git(repo, ["init", "-q", "-b", "main"]);
    write("src/feature.txt", "old");
    write("src/renamed-before.txt", "r");
    write("src/removed.txt", "gone soon");
    write("test/retired.test.ts", "it('retired', () => {});");
    commit("base");
    git(repo, ["checkout", "-q", "-b", "work"]);
    write("src/feature.txt", "new");
    commit("change one");
    write("src/added.txt", "added");
    git(repo, ["mv", "src/renamed-before.txt", "src/renamed-after.txt"]);
    git(repo, ["rm", "-q", "src/removed.txt", "test/retired.test.ts"]);
    write("test/feature.test.ts", "// AC1");
    commit("change two");
    write("scratch.txt", "uncommitted");

    // A stand-in runner: the "test" passes only when the change is present.
    const seen: string[] = [];
    const runner = (dir: string): TestRun => {
      const state = [
        readFileSync(join(dir, "src/feature.txt"), "utf8"),
        existsSync(join(dir, "src/added.txt")) ? "added" : "-",
        existsSync(join(dir, "src/renamed-after.txt")) ? "after" : existsSync(join(dir, "src/renamed-before.txt")) ? "before" : "?",
        existsSync(join(dir, "src/removed.txt")) ? "removed-back" : "removed-gone",
        existsSync(join(dir, "test/feature.test.ts")) ? "test" : "no-test",
      ].join(",");
      seen.push(state);
      return run([["test/feature.test.ts", "AC1: feature", state.startsWith("new") ? "passed" : "failed"]]);
    };

    const facts = branchFacts(repo, "main");
    expect(facts.dirty).toEqual(["?? scratch.txt"]);
    const check = revertCheck(repo, facts, runner);

    expect(seen).toEqual(["new,added,after,removed-gone,test", "old,-,before,removed-back,test"]);
    expect(check.revertedFiles.sort()).toEqual(["src/added.txt", "src/feature.txt", "src/removed.txt", "src/renamed-after.txt"]);
    expect(facts.removedTestLines).toEqual(["test/retired.test.ts (file deleted)"]);
    expect(check.branchUnchanged).toBe(true);
    expect(readFileSync(join(repo, "src/feature.txt"), "utf8")).toBe("new");
    expect(git(repo, ["worktree", "list"]).trim().split("\n")).toHaveLength(1);

    const [proof] = proveCriteria(parseCriteria("## Acceptance\n1. feature\n"), check, { criteria: {}, openFinds: [] }, noRecords);
    expect(proof!.status).toBe("proven");
    const [unlinked] = proveCriteria(parseCriteria("## Acceptance\n1. feature\n"), check, { criteria: {}, openFinds: [] }, noRecords, new Set(["test/other.test.ts"]));
    expect(unlinked!.status).toBe("unproven");
  });
});

describe("pr-proof: reading input files", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  const file = (name: string, text: string) => {
    dir ??= mkdtempSync(join(tmpdir(), "pr-proof-inputs-"));
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  };

  it("reads a risk file, and reports a missing or broken one instead of guessing", () => {
    expect(readRisk(undefined)).toEqual({ state: "missing" });
    expect(readRisk("/no/such/risk.json")).toEqual({ state: "missing", source: "/no/such/risk.json" });
    expect(readRisk(file("risk.json", '{"tier":"medium","reasons":[]}'))).toMatchObject({ state: "assessed", tier: "Medium" });
    expect(readRisk(file("broken.json", "{not json"))).toMatchObject({ state: "unreadable" });
  });

  it("reads gate history, and reports a broken file", () => {
    expect(readGateHistory(undefined)).toEqual({ state: "missing" });
    expect(readGateHistory(file("gates.json", '{"gates":[{"name":"spec","tries":1,"verdict":"ok"}]}'))).toMatchObject({
      state: "read",
      gates: [{ stage: "spec", attempts: 1, status: "ok" }],
    });
    expect(readGateHistory("/no/such/gates.json")).toMatchObject({ state: "unreadable" });
    expect(gatePassed("Passed")).toBe(true);
    expect(gatePassed("stopped")).toBe(false);
  });

  it("reads ci/last-run.json, and reports a missing or broken one", () => {
    expect(readCi("/no/such/last-run.json")).toEqual({ state: "missing" });
    expect(readCi(file("ci.json", '{"startedAt":"t","commit":"abc1234","status":"fail","steps":[{"step":"test","status":"fail"}]}'))).toEqual({
      state: "read",
      status: "fail",
      commit: "abc1234",
      startedAt: "t",
      steps: [{ step: "test", status: "fail" }],
    });
    expect(readCi(file("bad.json", "nope"))).toMatchObject({ state: "unreadable" });
  });

  it("reads a proof map file, and treats no map as an empty one", () => {
    expect(readProofMap(undefined)).toEqual({ criteria: {}, openFinds: [] });
    expect(readProofMap(file("map.json", '{"criteria":{"ac1":{"test":"t","record":"r","note":"n"}},"openFinds":[{"find":"f","record":"x"}]}'))).toEqual({
      criteria: { AC1: { tests: ["t"], records: ["r"], note: "n" } },
      openFinds: [{ summary: "f", record: "x" }],
    });
  });

  it("summarises a record folder or file, counting failed vendor calls", () => {
    const calls = file("run/mailchimp.calls.jsonl", '{"status":429}\n{"status":200}\n{"response":{"status":503}}\n\n');
    file("run/notes.md", "one\ntwo\n");
    expect(summariseRecord(dirname(calls))).toEqual({
      path: dirname(calls),
      exists: true,
      files: [
        { name: "mailchimp.calls.jsonl", lines: 3, statusCounts: { "429": 1, "503": 1 } },
        { name: "notes.md", lines: 2, statusCounts: {} },
      ],
    });
    expect(summariseRecord(calls).files).toHaveLength(1);
    expect(summariseRecord("/no/such/record")).toEqual({ path: "/no/such/record", exists: false, files: [] });
  });
});

describe("pr-proof: rendering edge cases", () => {
  it("handles no criteria, unrated risk, failed CI, failed gates, a runner that could not run and a branch with only tests", () => {
    const empty: TestRun = { ran: false, tests: [], failedFiles: ["test/a.test.ts"], error: "boom" };
    const check: RevertCheck = { checks: { state: "missing" }, atHead: empty, reverted: empty, revertedFiles: [], branchUnchanged: false };
    const report = baseReport([], check);
    report.risk = { state: "unreadable", source: "r.json", error: "bad" };
    report.ci = { state: "read", status: "fail", commit: "", steps: [{ step: "test", status: "fail" }] };
    report.gates = { state: "read", source: "g", gates: [{ stage: "implement", attempts: 3, status: "stopped", detail: "red twice" }] };
    report.scenarios = [{ path: "var/x", exists: false, files: [] }];
    report.facts.dirty = [" M src/a.ts"];
    report.facts.changed = [{ status: "R", path: "test/new.test.ts", fromPath: "test/old.test.ts" }];
    const items = lookHere(report);
    expect(items).toEqual(
      expect.arrayContaining([
        "No acceptance criteria found in `intent/ENG-1/spec.md`, so nothing below is proven against the spec.",
        "Risk file `r.json` could not be read (bad); treat the branch as unrated.",
        "CI failed at the branch head: test.",
        "Gate **implement** did not pass (stopped): red twice.",
        "The tests could not be run at the branch head: boom.",
        "Test file(s) fail to load at the branch head: `test/a.test.ts`.",
        "The branch changes no non-test file, so no test can fail when the change is reverted.",
        "The branch's HEAD or working tree changed while the revert check ran. Rerun the proof writer.",
        "1 uncommitted change(s) in the working tree; they are not part of this proof.",
        "Record `var/x` was given but does not exist.",
      ]),
    );
    const md = renderMarkdown({ ...report, lookHere: items });
    expect(md).toContain("**Risk:** **unrated** (`r.json` unreadable)");
    expect(md).toContain("None found in the spec.");
    expect(md).toContain("could not run (boom)");
    expect(md).toContain("**Revert check:** not possible");
    expect(md).toContain("- R `test/new.test.ts` (from `test/old.test.ts`)");
    expect(renderMarkdown({ ...report, risk: { state: "missing" }, ci: { state: "missing" }, lookHere: [] })).toContain("Nothing unusual found.");
  });

  it("finds a test by file and name, by title, and not when two tests share a title", () => {
    const tests = run([
      ["test/a.test.ts", "a > same", "passed"],
      ["test/b.test.ts", "b > same", "passed"],
      ["test/b.test.ts", "b > only here", "passed"],
    ]).tests;
    expect(findTest(tests, "test/a.test.ts > a > same")?.file).toBe("test/a.test.ts");
    expect(findTest(tests, "test/b.test.ts: b > same")?.file).toBe("test/b.test.ts");
    expect(findTest(tests, "only here")?.name).toBe("b > only here");
    expect(findTest(tests, "same")).toBeUndefined();
  });

  it("matches criterion ids in test names without matching longer ids", () => {
    expect(idPattern("AC1").test("AC-1: works")).toBe(true);
    expect(idPattern("AC1").test("ac 01 works")).toBe(true);
    expect(idPattern("AC1").test("AC12: other")).toBe(false);
    expect(idPattern("AC2b").test("AC2b: part b")).toBe(true);
    expect(idPattern("AC3#2").test("AC3 named")).toBe(false); // a repeated id links nothing by name
  });
});
