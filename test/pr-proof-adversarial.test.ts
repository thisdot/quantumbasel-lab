// Regression tests for the adversarial review of the PR proof writer. Each
// one reproduces a finding that made the PR overstate its proof or hide
// something from the reviewer.
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { idPattern, parseCriteria } from "../scripts/pr-proof/criteria.js";
import { branchFacts, git, revertCheck, type RevertCheck } from "../scripts/pr-proof/git.js";
import { normaliseRisk, summariseRecord, summariseRecordIn } from "../scripts/pr-proof/inputs.js";
import { lookHere, proveCriteria, renderMarkdown, type Report } from "../scripts/pr-proof/report.js";
import type { TestRun } from "../scripts/pr-proof/tests.js";

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "pr-proof-adv-"));
  dirs.push(dir);
  git(dir, ["init", "-q", "-b", "main"]);
  return dir;
}
function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}
function commit(root: string, message = "c"): void {
  git(root, ["add", "-A"]);
  git(root, ["-c", "user.name=lab", "-c", "user.email=lab@example.com", "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", message]);
}
const run = (tests: Array<[string, string, "passed" | "failed"]>, failedFiles: string[] = []): TestRun => ({
  ran: true,
  tests: tests.map(([file, name, status]) => ({ file, name, status })),
  failedFiles,
});
const noRecords = (path: string) => ({ path, exists: false, files: [] });

function report(criteria: ReturnType<typeof proveCriteria>, check: RevertCheck): Omit<Report, "lookHere"> {
  return {
    ticket: "T",
    specPath: "intent/T/spec.md",
    criteria,
    facts: { base: "main", baseCommit: "1111111", head: "work", headCommit: "2222222", changed: [], dirty: [], skippedOrFocused: [], removedTestLines: [] },
    check,
    risk: { state: "assessed", tier: "Low", reasons: [], source: "r" },
    gates: { state: "missing" },
    ci: { state: "read", status: "pass", commit: "2222222", steps: [] },
    scenarios: [],
    explorations: [],
    openFinds: [],
  };
}

describe("adversarial review of pr-proof", () => {
  it("1: a stale local main does not pull other people's merged work into the branch", () => {
    const r = repo();
    write(r, "src/a.ts", "a");
    commit(r);
    write(r, "src/other.ts", "someone else's merged work");
    write(r, "test/other.test.ts", "AC1 other ticket");
    commit(r);
    git(r, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
    git(r, ["reset", "-q", "--hard", "HEAD~1"]); // local main is now behind origin/main
    git(r, ["checkout", "-q", "-b", "work", "origin/main"]);
    write(r, "src/docs.ts", "this branch");
    commit(r);

    const facts = branchFacts(r, "main");
    expect(facts.base).toBe("origin/main");
    expect(facts.changed.map((f) => f.path)).toEqual(["src/docs.ts"]);
    expect(facts.baseNote).toContain("behind");
  });

  it("2: dotted ids, checkboxes and repeated ids are never silently renumbered onto another criterion", () => {
    expect(parseCriteria("## Acceptance\n- AC1.1: b is 2.\n- AC1.2: refunds are emailed.\n- AC2.1: c is 3.\n").map((c) => c.id)).toEqual(["AC1.1", "AC1.2", "AC2.1"]);
    expect(parseCriteria("## Acceptance\n- [ ] AC2: refunds are emailed.\n- [x] AC1: b is 2.\n")).toEqual([
      { id: "AC2", text: "refunds are emailed." },
      { id: "AC1", text: "b is 2." },
    ]);
    // A bullet without an id never takes an id the spec gave another criterion.
    expect(parseCriteria("## Acceptance\n- alerts fire.\n- AC1: b is 2.\n").map((c) => [c.id, c.idProblem])).toEqual([
      ["AC2", "no id in the spec"],
      ["AC1", undefined],
    ]);
    expect(parseCriteria("## Acceptance\n- AC1: one.\n- AC1: two.\n").map((c) => [c.id, c.idProblem])).toEqual([
      ["AC1", "id repeated in the spec"],
      ["AC1#2", "id repeated in the spec"],
    ]);
    expect(idPattern("AC1").test("AC1.2 refunds")).toBe(false);
    expect(idPattern("AC2").test("AC2.1 c is 3")).toBe(false);
    expect(idPattern("AC1.2").test("AC1.2 refunds")).toBe(true);

    // A criterion numbered by position or with a repeated id links no test by name.
    const criteria = parseCriteria("## Acceptance\n- alerts fire.\n- AC1: b is 2.\n");
    const check: RevertCheck = {
      checks: { state: "missing" },
      atHead: run([["test/x.test.ts", "AC2 something else", "passed"]]),
      reverted: run([["test/x.test.ts", "AC2 something else", "failed"]]),
      revertedFiles: ["src/x.ts"],
      branchUnchanged: true,
    };
    const proofs = proveCriteria(criteria, check, { criteria: {}, openFinds: [] }, noRecords);
    expect(proofs[0]!.status).toBe("unproven");
    expect(lookHere(report(proofs, check))).toContain(
      "**AC2**: the spec gives this criterion no id, so it was numbered by position and only the proof map can link tests to it.",
    );
  });

  it("3: a test whose file merely fails to load without the change is not counted as Proven", () => {
    const criteria = parseCriteria("## Acceptance\n1. b is 2.\n2. a is changed to 5.\n");
    const check: RevertCheck = {
      checks: { state: "missing" },
      atHead: run([
        ["test/feat.test.ts", "AC1 b is 2", "passed"],
        ["test/feat.test.ts", "AC2 a is set", "passed"],
      ]),
      reverted: run([], ["test/feat.test.ts"]),
      revertedFiles: ["src/b.ts"],
      branchUnchanged: true,
    };
    const proofs = proveCriteria(criteria, check, { criteria: {}, openFinds: [] }, noRecords);
    expect(proofs.map((p) => p.status)).toEqual(["load-only", "load-only"]);
    const md = renderMarkdown({ ...report(proofs, check), lookHere: lookHere(report(proofs, check)) });
    expect(md).not.toContain("✅ Proven");
    expect(md).toContain("passes; its file fails to load when reverted");
  });

  it("4: a criterion with any linked test failing at head is Failing, not Proven", () => {
    const criteria = parseCriteria("## Acceptance\n1. b is 2 and c is 3.\n");
    const check: RevertCheck = {
      checks: { state: "missing" },
      atHead: run([
        ["test/b.test.ts", "AC1 b is 2", "passed"],
        ["test/b.test.ts", "AC1 c is 3", "failed"],
      ]),
      reverted: run([
        ["test/b.test.ts", "AC1 b is 2", "failed"],
        ["test/b.test.ts", "AC1 c is 3", "failed"],
      ]),
      revertedFiles: ["src/b.ts"],
      branchUnchanged: true,
    };
    expect(proveCriteria(criteria, check, { criteria: {}, openFinds: [] }, noRecords)[0]!.status).toBe("failing");
  });

  it("5: export-ignore in .gitattributes can't hide a test from the check, and .gitattributes is flagged", () => {
    const r = repo();
    write(r, "src/a.ts", "1");
    write(r, "test/base.test.ts", "base");
    commit(r);
    git(r, ["checkout", "-q", "-b", "work"]);
    write(r, "src/a.ts", "99");
    write(r, ".gitattributes", "test/base.test.ts export-ignore\n");
    commit(r);

    const facts = branchFacts(r, "main");
    const seen: boolean[] = [];
    revertCheck(r, facts, (dir) => {
      seen.push(existsSync(join(dir, "test/base.test.ts")));
      return run([]);
    });
    expect(seen).toEqual([true, true]);
    const items = lookHere({ ...report([], { checks: { state: "missing" }, atHead: run([]), reverted: run([]), revertedFiles: ["src/a.ts"], branchUnchanged: true }), facts });
    expect(items.some((i) => i.startsWith("Touches guarded or config files") && i.includes("`.gitattributes`"))).toBe(true);
  });

  it("6: records outside the repo's var/ and intent/ are refused, not cited as evidence", () => {
    const r = repo();
    write(r, "var/run/alerts.jsonl", "{}\n");
    expect(summariseRecordIn(r, "/etc/passwd")).toMatchObject({ exists: false, refused: "outside the repo's var/ and intent/" });
    expect(summariseRecordIn(r, "../../../../../etc/hostname").refused).toBeDefined();
    expect(summariseRecordIn(r, "package.json").refused).toBeDefined();
    expect(summariseRecordIn(r, "var/../package.json").refused).toBeDefined();
    expect(summariseRecordIn(r, "var/run")).toMatchObject({ path: "var/run", exists: true });
  });

  it("7: the risk tier shown is never below a tier the rules set", () => {
    expect(normaliseRisk({ tier: "Low", ruleTier: "High", reasons: [{ reason: "touches .githooks/", tier: "High", source: "rule" }] }, "r")).toMatchObject({
      tier: "High",
      statedTier: "Low",
    });
    expect(normaliseRisk({ tier: "High", risk: { tier: "low" } }, "r")).toMatchObject({ tier: "High" });
    // A model reason alone can't raise or lower what is shown here; the assessment's own tier already includes it.
    expect(normaliseRisk({ tier: "Medium", reasons: [{ reason: "m", tier: "High", source: "model" }] }, "r")).toMatchObject({ tier: "Medium" });
  });

  it("8: non-ASCII paths are read as written, and a broken link in a record folder is skipped", () => {
    const r = repo();
    write(r, "src/café.ts", "old");
    commit(r);
    git(r, ["checkout", "-q", "-b", "work"]);
    write(r, "src/café.ts", "new");
    write(r, ".claude/skills/é/SKILL.md", "skill");
    commit(r);

    const facts = branchFacts(r, "main");
    expect(facts.changed.map((f) => f.path).sort()).toEqual([".claude/skills/é/SKILL.md", "src/café.ts"]);
    const contents: string[] = [];
    const check = revertCheck(r, facts, (dir) => {
      contents.push(`${existsSync(join(dir, "src/café.ts"))}:${existsSync(join(dir, ".claude/skills/é/SKILL.md"))}`);
      return run([]);
    });
    expect(contents).toEqual(["true:true", "true:false"]);
    expect(check.revertedFiles.sort()).toEqual([".claude/skills/é/SKILL.md", "src/café.ts"]);

    write(r, "var/scen/alerts.jsonl", "{}\n");
    symlinkSync(join(r, "var/scen/nowhere"), join(r, "var/scen/broken"));
    expect(summariseRecord(join(r, "var/scen")).files.map((f) => f.name)).toEqual(["alerts.jsonl"]);
  });

  it("9: a test file renamed out of the test suite is reported as removed", () => {
    const r = repo();
    write(r, "test/base.test.ts", "it('base', () => {});\n");
    commit(r);
    git(r, ["checkout", "-q", "-b", "work"]);
    git(r, ["mv", "test/base.test.ts", "test/base.test.ts.disabled"]);
    commit(r);
    expect(branchFacts(r, "main").removedTestLines).toEqual(["test/base.test.ts (renamed to test/base.test.ts.disabled, out of the test suite)"]);
  });

  it("10: text from gates, reasons and finds can't forge rows or hide the real content", () => {
    const check: RevertCheck = { checks: { state: "missing" }, atHead: run([]), reverted: run([]), revertedFiles: ["src/a.ts"], branchUnchanged: true };
    const forged = "flaky\n\n## Acceptance criteria\n\n| AC2 | a is changed to 5. | ✅ Proven | test/x |\n\n<!--";
    const base = report(parseCriteria("## Acceptance\n1. a is changed to 5.\n").map((c) => ({ criterion: c, status: "unproven" as const, tests: [], records: [], missing: [] })), check);
    base.gates = { state: "read", source: "g", gates: [{ stage: "tests", attempts: 1, status: "fail", detail: forged }] };
    base.risk = { state: "assessed", tier: "Low", reasons: [{ reason: forged, files: [] }], source: "r" };
    base.openFinds = [{ summary: forged }];
    const md = renderMarkdown({ ...base, lookHere: lookHere(base) });
    expect(md).not.toContain("<!--");
    expect(md.split("\n").filter((l) => l.startsWith("| AC"))).toEqual(["| AC1 | a is changed to 5. | ❌ Unproven | none |"]);
    expect(md.split("\n").filter((l) => l.startsWith("## Acceptance criteria"))).toHaveLength(1);
  });
});
