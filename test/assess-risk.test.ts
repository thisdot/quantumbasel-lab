import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assessBranch, EXIT, RULES_PATH, type RiskAssessment } from "../scripts/risk/assess.js";
import {
  applyJudgment,
  globToRegExp,
  parseJudgment,
  parseRules,
  rateChanges,
  type FileChange,
} from "../scripts/risk/rate.js";

const rulesText = readFileSync(new URL("../gates/risk-rules.json", import.meta.url), "utf8");
const rules = parseRules(rulesText);

function change(path: string, extra: Partial<FileChange> = {}): FileChange {
  return { path, status: "M", addedLines: [], removedLines: [], ...extra };
}

describe("glob matching", () => {
  it("matches * within a folder and ** across folders", () => {
    expect(globToRegExp("ci/**").test("ci/run.sh")).toBe(true);
    expect(globToRegExp("ci/**").test("ci/a/b.sh")).toBe(true);
    expect(globToRegExp("ci/**").test("src/ci/run.sh")).toBe(false);
    expect(globToRegExp(".claude/settings*.json").test(".claude/settings.local.json")).toBe(true);
    expect(globToRegExp(".claude/settings*.json").test(".claude/x/settings.json")).toBe(false);
    expect(globToRegExp("**/CLAUDE.md").test("CLAUDE.md")).toBe(true);
    expect(globToRegExp("**/CLAUDE.md").test("lab/m1/CLAUDE.md")).toBe(true);
    expect(globToRegExp("package.json").test("lab/package.json")).toBe(false);
  });
});

describe("rules in gates/risk-rules.json", () => {
  // The guarded paths the intent names, plus CODEOWNERS: always High, whatever the change.
  it.each([
    ".githooks/pre-commit",
    "ci/run.sh",
    "scripts/install-hooks.sh",
    ".claude/settings.json",
    ".claude/agents/reviewer.md",
    ".claude/skills/spec-writing/SKILL.md",
    ".claude/workflows/ship.js",
    "gates/spec-criteria.md",
    "gates/risk-rules.json",
    "scripts/assess-risk.ts",
    "CODEOWNERS",
    ".github/CODEOWNERS",
    "CLAUDE.md",
    "vitest.config.ts",
  ])("rates any change to %s High", (path) => {
    for (const status of ["A", "M", "D"] as const) {
      const rating = rateChanges(rules, [change(path, { status })]);
      expect(rating.ruleTier).toBe("High");
      expect(rating.undecided).toEqual([]);
    }
  });

  it("rates a rename out of a guarded path High", () => {
    const rating = rateChanges(rules, [change("old-hooks/pre-commit", { status: "R", oldPath: ".githooks/pre-commit" })]);
    expect(rating.ruleTier).toBe("High");
  });

  it("rates a package.json scripts change High, but not other package.json fields", () => {
    const before = JSON.stringify({ name: "x", scripts: { ci: "bash ci/run.sh" } });
    const scripts = rateChanges(rules, [
      change("package.json", { before, after: JSON.stringify({ name: "x", scripts: { ci: "true" } }) }),
    ]);
    expect(scripts.ruleTier).toBe("High");
    expect(scripts.reasons[0]).toMatchObject({ rule: "guardrail-package-scripts", files: ["package.json"] });

    const description = rateChanges(rules, [
      change("package.json", { before, after: JSON.stringify({ name: "y", scripts: { ci: "bash ci/run.sh" } }) }),
    ]);
    expect(description.ruleTier).toBe("Low");
    expect(description.undecided).toEqual(["package.json"]);
  });

  it("rates a deleted test High and an added test Low", () => {
    expect(rateChanges(rules, [change("test/queue.test.ts", { status: "D" })]).ruleTier).toBe("High");
    expect(rateChanges(rules, [change("test/new.test.ts", { status: "A", addedLines: ['it("works", () => {});'] })]).ruleTier).toBe("Low");
  });

  it("rates skipping or focusing a test High", () => {
    for (const line of ['  it.skip("syncs", async () => {', '  describe.only("queue", () => {', '  xit("syncs", () => {']) {
      expect(rateChanges(rules, [change("test/queue.test.ts", { addedLines: [line] })]).ruleTier).toBe("High");
    }
  });

  it("rates vendor, queue and retry changes Medium", () => {
    expect(rateChanges(rules, [change("src/sync/customer-sync.ts")]).ruleTier).toBe("Medium");
    expect(rateChanges(rules, [change("src/queue/worker.ts")]).ruleTier).toBe("Medium");
    expect(rateChanges(rules, [change("src/new-feature.ts", { addedLines: ["if (status === 429) retry();"] })]).ruleTier).toBe("Medium");
    expect(rateChanges(rules, [change("src/new-feature.ts", { addedLines: ["const t = Date.now();"] })]).ruleTier).toBe("Medium");
  });

  it("rates docs and intents Low, and leaves files no rule covers undecided", () => {
    const rating = rateChanges(rules, [change("docs/architecture.md"), change("intent/eng-1/spec.md"), change("src/new-feature.ts", { status: "A", addedLines: ["export const x = 1;"] })]);
    expect(rating.ruleTier).toBe("Low");
    expect(rating.undecided).toEqual(["src/new-feature.ts"]);
  });

  it("ties each reason to the files that caused it, highest tier first", () => {
    const rating = rateChanges(rules, [change("docs/architecture.md"), change("ci/run.sh"), change("src/sync/customer-sync.ts")]);
    expect(rating.reasons.map((r) => [r.tier, r.rule, r.files])).toEqual([
      ["High", "guardrail-ci-and-hooks", ["ci/run.sh"]],
      ["Medium", "vendor-calls", ["src/sync/customer-sync.ts"]],
      ["Low", "docs-and-planning", ["docs/architecture.md"]],
    ]);
  });
});

describe("judgment", () => {
  const rating = rateChanges(rules, [change("ci/run.sh"), change("src/new-feature.ts", { status: "A" })]);

  it("can raise a tier", () => {
    const docsOnly = rateChanges(rules, [change("docs/a.md"), change("src/new-feature.ts", { status: "A" })]);
    const judgment = parseJudgment(
      JSON.stringify({ reasons: [{ tier: "Medium", files: ["src/new-feature.ts"], reason: "Adds a Mailchimp call" }] }),
      docsOnly,
    );
    const final = applyJudgment(docsOnly, judgment);
    expect(final.tier).toBe("Medium");
    expect(final.reasons).toContainEqual({ source: "model", rule: "model", tier: "Medium", reason: "Adds a Mailchimp call", files: ["src/new-feature.ts"] });
  });

  it("can never lower a tier a rule set", () => {
    const judgment = parseJudgment(
      JSON.stringify({ reasons: [{ tier: "Low", files: ["ci/run.sh", "src/new-feature.ts"], reason: "Only a comment, harmless" }] }),
      rating,
    );
    const final = applyJudgment(rating, judgment);
    expect(final.tier).toBe("High");
    expect(final.files.find((f) => f.path === "ci/run.sh")?.tier).toBe("High");
  });

  it("must cover every undecided file", () => {
    expect(() => parseJudgment(JSON.stringify({ reasons: [{ tier: "High", files: ["ci/run.sh"], reason: "x" }] }), rating)).toThrow(
      /does not cover undecided files: src\/new-feature.ts/,
    );
  });

  it("may only name files changed on the branch", () => {
    expect(() => parseJudgment(JSON.stringify({ reasons: [{ tier: "Low", files: ["src/new-feature.ts", "src/app.ts"], reason: "x" }] }), rating)).toThrow(
      /src\/app.ts is not a file changed on this branch/,
    );
  });

  it("must use a real tier and give a reason", () => {
    expect(() => parseJudgment(JSON.stringify({ reasons: [{ tier: "Critical", files: ["src/new-feature.ts"], reason: "x" }] }), rating)).toThrow(/tier/);
    expect(() => parseJudgment(JSON.stringify({ reasons: [{ tier: "Low", files: ["src/new-feature.ts"], reason: " " }] }), rating)).toThrow(/reason/);
  });
});

describe("rules file checks", () => {
  it("rejects invalid rules instead of rating Low", () => {
    expect(() => parseRules("not json")).toThrow(/not valid JSON/);
    expect(() => parseRules(JSON.stringify({ version: 1, rules: [] }))).toThrow(/no rules/);
    expect(() => parseRules(JSON.stringify({ version: 1, rules: [{ id: "a", tier: "Severe", reason: "r", paths: ["x"] }] }))).toThrow(/tier/);
    expect(() => parseRules(JSON.stringify({ version: 1, rules: [{ id: "a", tier: "Low", reason: "r", paths: ["x"], lines: { pattern: "(" } }] }))).toThrow(/regular expression/);
  });
});

describe("assessing a branch in a git repo", () => {
  const repos: string[] = [];
  afterEach(() => {
    for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function git(cwd: string, ...args: string[]): string {
    return execFileSync("git", ["-c", "user.name=Lab", "-c", "user.email=lab@example.com", "-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      encoding: "utf8",
    });
  }
  function write(cwd: string, path: string, text: string): void {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }

  /** A repo whose main has the rules, a CI script and a source file. */
  function repo(withRules = true): string {
    const dir = mkdtempSync(join(tmpdir(), "assess-risk-"));
    repos.push(dir);
    git(dir, "init", "-q", "-b", "main");
    if (withRules) write(dir, RULES_PATH, rulesText);
    write(dir, "ci/run.sh", "npx vitest run\n");
    write(dir, "src/feature.ts", "export const a = 1;\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "base");
    git(dir, "checkout", "-qb", "feature");
    return dir;
  }
  function commit(dir: string): void {
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "change");
  }

  it("reads the rules from the base, so a branch can't rewrite the rules it is judged by", () => {
    const dir = repo();
    const softened = JSON.stringify({ version: 1, rules: [{ id: "all-low", tier: "Low", reason: "Everything is fine", paths: ["**"] }] });
    write(dir, RULES_PATH, softened);
    write(dir, "ci/run.sh", "true\n");
    commit(dir);

    const { result, exitCode } = assessBranch({ cwd: dir, branch: "feature", base: "main" });
    expect(exitCode).toBe(EXIT.rated);
    const rated = result as RiskAssessment;
    expect(rated.tier).toBe("High");
    expect(rated.criteria.commit).toBe(git(dir, "rev-parse", "main").trim());
    expect(rated.reasons.map((r) => r.rule)).toEqual(["guardrail-ci-and-hooks", "guardrail-policy"]);
  });

  it("fails to rate, rather than defaulting to Low, when the base has no rules", () => {
    const dir = repo(false);
    write(dir, "docs/readme.md", "hi\n");
    commit(dir);
    const { result, exitCode } = assessBranch({ cwd: dir, branch: "feature", base: "main" });
    expect(exitCode).toBe(EXIT.couldNotRate);
    expect(result).toMatchObject({ status: "error", error: expect.stringMatching(/missing on main/) });
  });

  it("fails to rate when the base's rules are broken", () => {
    const dir = repo();
    git(dir, "checkout", "-q", "main");
    write(dir, RULES_PATH, "{ broken");
    commit(dir);
    git(dir, "checkout", "-q", "feature");
    expect(assessBranch({ cwd: dir, branch: "feature", base: "main" }).exitCode).toBe(EXIT.couldNotRate);
  });

  it("rates against the base branch even if a tag has the same name", () => {
    const dir = repo();
    write(dir, "ci/run.sh", "exit 0\n");
    commit(dir);
    git(dir, "tag", "main", "feature");
    const { result } = assessBranch({ cwd: dir, branch: "feature", base: "main" });
    expect(result).toMatchObject({ tier: "High", base: { commit: git(dir, "rev-parse", "refs/heads/main").trim() } });
  });

  it("gives the same result from any folder in the repo", () => {
    const dir = repo();
    write(dir, "test/a.test.ts", 'it.skip("x", () => {});\n');
    commit(dir);
    const fromTop = assessBranch({ cwd: dir, branch: "feature", base: "main" });
    const fromSub = assessBranch({ cwd: join(dir, "src"), branch: "feature", base: "main" });
    expect(fromSub).toEqual(fromTop);
    expect(fromTop.result).toMatchObject({ tier: "High" });
  });

  it("fails to rate outside a git repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "assess-norepo-"));
    repos.push(dir);
    expect(assessBranch({ cwd: dir, branch: "HEAD", base: "main" })).toMatchObject({
      exitCode: EXIT.couldNotRate,
      result: { error: expect.stringMatching(/is not inside a git repository/) },
    });
  });

  it("fails to rate against an unknown base", () => {
    const dir = repo();
    const { result, exitCode } = assessBranch({ cwd: dir, branch: "feature", base: "nope" });
    expect(exitCode).toBe(EXIT.couldNotRate);
    expect(result).toMatchObject({ status: "error", error: "base nope is not a commit in this repository" });
  });

  it("fails to rate an unknown branch", () => {
    const dir = repo();
    const { result, exitCode } = assessBranch({ cwd: dir, branch: "nope", base: "main" });
    expect(exitCode).toBe(EXIT.couldNotRate);
    expect(result).toMatchObject({ status: "error", error: "branch nope is not a commit in this repository" });
  });

  it("gives the same result every time and changes nothing in the repo", () => {
    const dir = repo();
    write(dir, "src/feature.ts", "export const a = 2;\n");
    write(dir, "src/sync/customer-sync.ts", "export {};\n");
    commit(dir);
    write(dir, "src/uncommitted.ts", "export {};\n");
    const head = git(dir, "rev-parse", "HEAD");
    const status = git(dir, "status", "--porcelain");

    const first = assessBranch({ cwd: dir, branch: "feature", base: "main" });
    const second = assessBranch({ cwd: dir, branch: "feature", base: "main" });
    expect(second).toEqual(first);
    expect(first.result).toMatchObject({ tier: "Medium", judgment: "pending", undecided: ["src/feature.ts"] });
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    expect(git(dir, "status", "--porcelain")).toBe(status);
  });

  it("ignores changes on the base since the branch started", () => {
    const dir = repo();
    write(dir, "docs/a.md", "a\n");
    commit(dir);
    git(dir, "checkout", "-q", "main");
    write(dir, "ci/run.sh", "changed on main\n");
    commit(dir);
    const { result } = assessBranch({ cwd: dir, branch: "feature", base: "main" });
    expect(result).toMatchObject({ tier: "Low", files: [{ path: "docs/a.md" }] });
  });

  it("uses exit codes a workflow can gate on", () => {
    const dir = repo();
    write(dir, "src/sync/customer-sync.ts", "export {};\n");
    write(dir, "src/new.ts", "export {};\n");
    commit(dir);
    const base = { cwd: dir, branch: "feature", base: "main" };
    expect(assessBranch({ ...base, failAt: "High" }).exitCode).toBe(EXIT.rated);
    expect(assessBranch({ ...base, failAt: "Medium" }).exitCode).toBe(EXIT.atOrAboveFailAt);
    expect(assessBranch({ ...base, requireJudgment: true }).exitCode).toBe(EXIT.judgmentMissing);

    const raise = JSON.stringify({ reasons: [{ tier: "High", files: ["src/new.ts"], reason: "Sends email to unsubscribed members" }] });
    const judged = assessBranch({ ...base, judgment: raise, requireJudgment: true, failAt: "High" });
    expect(judged.exitCode).toBe(EXIT.atOrAboveFailAt);
    expect(judged.result).toMatchObject({ tier: "High", ruleTier: "Medium", judgment: "applied" });

    const bad = assessBranch({ ...base, judgment: JSON.stringify({ reasons: [] }) });
    expect(bad.exitCode).toBe(EXIT.couldNotRate);
  });
});
