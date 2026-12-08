import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCriteria } from "../scripts/pr-proof/criteria.js";
import { branchFacts, git, revertCheck, type RevertCheck } from "../scripts/pr-proof/git.js";
import { normaliseGates, normaliseProofMap, normaliseRisk, type ProofMap, type RecordSummary } from "../scripts/pr-proof/inputs.js";
import { lookHere, proveCriteria, renderMarkdown, type Report } from "../scripts/pr-proof/report.js";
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

  it("flags guarded files, gate retries, a missing risk tier and a stale CI result", () => {
    const report = baseReport(proofs, check);
    report.facts.changed.push({ status: "M", path: "ci/run.sh" }, { status: "M", path: ".claude/settings.json" });
    report.gates = { state: "read", source: "g", gates: [{ stage: "verify", attempts: 3, status: "pass" }] };
    report.risk = { state: "missing" };
    report.ci = { state: "read", status: "pass", commit: "0000000", steps: [] };
    let items = lookHere(report);
    expect(items).toContain("Touches guarded or config files: `ci/run.sh`, `.claude/settings.json`.");
    expect(items).toContain("Gate **verify** needed 2 retries.");
    expect(items).toContain("Risk tier not assessed: no risk file was given or it does not exist.");
    expect(items).toContain("CI result is for commit `0000000`, not the branch head `abcdef1`.");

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
    commit("base");
    git(repo, ["checkout", "-q", "-b", "work"]);
    write("src/feature.txt", "new");
    commit("change one");
    write("src/added.txt", "added");
    git(repo, ["mv", "src/renamed-before.txt", "src/renamed-after.txt"]);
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
        existsSync(join(dir, "test/feature.test.ts")) ? "test" : "no-test",
      ].join(",");
      seen.push(state);
      return run([["test/feature.test.ts", "AC1: feature", state.startsWith("new") ? "passed" : "failed"]]);
    };

    const facts = branchFacts(repo, "main");
    expect(facts.dirty).toEqual(["?? scratch.txt"]);
    const check = revertCheck(repo, facts, runner);

    expect(seen).toEqual(["new,added,after,test", "old,-,before,test"]);
    expect(check.revertedFiles.sort()).toEqual(["src/added.txt", "src/feature.txt", "src/renamed-after.txt"]);
    expect(check.branchUnchanged).toBe(true);
    expect(readFileSync(join(repo, "src/feature.txt"), "utf8")).toBe("new");
    expect(git(repo, ["worktree", "list"]).trim().split("\n")).toHaveLength(1);

    const [proof] = proveCriteria(parseCriteria("## Acceptance\n1. feature\n"), check, { criteria: {}, openFinds: [] }, noRecords);
    expect(proof!.status).toBe("proven");
    const [unlinked] = proveCriteria(parseCriteria("## Acceptance\n1. feature\n"), check, { criteria: {}, openFinds: [] }, noRecords, new Set(["test/other.test.ts"]));
    expect(unlinked!.status).toBe("unproven");
  });
});
