/**
 * The assessor's deterministic pieces one by one: tiers, globs, rule matching,
 * the rules-file and judgment checks, git change listing, argument parsing,
 * the command itself and its summary.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EXIT, RULES_PATH, summarize, type AssessOutcome, type RiskAssessment } from "../scripts/risk/assess.js";
import { parseArgs, runCli, USAGE } from "../scripts/risk/cli.js";
import { listChanges, mergeBase, readAtCommit, resolveCommit } from "../scripts/risk/git.js";
import {
  applyJudgment,
  globToRegExp,
  isTier,
  matchesAny,
  maxTier,
  parseJudgment,
  parseRules,
  rateChanges,
  ruleFires,
  sortReasons,
  byCodePoint,
  tierRank,
  type FileChange,
  type Rule,
  type RiskRules,
} from "../scripts/risk/rate.js";

const rulesText = readFileSync(new URL("../gates/risk-rules.json", import.meta.url), "utf8");

function change(path: string, extra: Partial<FileChange> = {}): FileChange {
  return { path, status: "M", addedLines: [], removedLines: [], ...extra };
}
function rule(extra: Partial<Rule>): Rule {
  return { id: "r", tier: "Medium", reason: "because", paths: ["**"], ...extra };
}
function rulesOf(...list: Rule[]): RiskRules {
  return { version: 1, rules: list, judgmentGuidance: [] };
}

describe("tiers", () => {
  it("orders Low < Medium < High", () => {
    expect([tierRank("Low"), tierRank("Medium"), tierRank("High")]).toEqual([0, 1, 2]);
  });
  it("takes the highest tier, Low when there are none", () => {
    expect(maxTier()).toBe("Low");
    expect(maxTier("Medium", "Low")).toBe("Medium");
    expect(maxTier("Low", "High", "Medium")).toBe("High");
  });
  it("knows a tier when it sees one", () => {
    expect(isTier("High")).toBe(true);
    expect(isTier("high")).toBe(false);
    expect(isTier(2)).toBe(false);
  });
});

describe("globs", () => {
  it.each([
    ["*.md", "README.md", true],
    ["*.md", "docs/README.md", false],
    ["docs/*.md", "docs/a.md", true],
    ["docs/*.md", "docs/x/a.md", false],
    ["docs/**", "docs/x/y/a.md", true],
    ["**/x.ts", "x.ts", true],
    ["**/x.ts", "a/b/x.ts", true],
    ["a/**/x.ts", "a/x.ts", true],
    ["a/**/x.ts", "a/b/c/x.ts", true],
    ["src/**", "src", false],
    ["file?.ts", "file1.ts", true],
    ["file?.ts", "file/.ts", false],
    ["a+b(c).json", "a+b(c).json", true],
    ["a.json", "aXjson", false],
  ])("%s on %s is %s", (glob, path, expected) => {
    expect(globToRegExp(glob).test(path)).toBe(expected);
  });
  it("matches any of several globs", () => {
    expect(matchesAny("ci/run.sh", ["docs/**", "ci/**"])).toBe(true);
    expect(matchesAny("src/a.ts", ["docs/**", "ci/**"])).toBe(false);
  });
});

describe("when a rule fires", () => {
  it("matches the old path of a rename too", () => {
    expect(ruleFires(rule({ paths: ["ci/**"] }), change("elsewhere/run.sh", { status: "R", oldPath: "ci/run.sh" }))).toBe(true);
  });
  it.each([
    ["added", "A", true],
    ["added", "M", false],
    ["deleted", "D", true],
    ["deleted", "R", false],
    ["changed", "A", true],
    ["changed", "D", true],
  ] as const)("when %s fires on status %s: %s", (when, status, expected) => {
    expect(ruleFires(rule({ when }), change("x", { status }))).toBe(expected);
  });
  it.each([
    ["added", ["needle"], [], true],
    ["added", [], ["needle"], false],
    ["removed", [], ["needle"], true],
    ["removed", ["needle"], [], false],
    ["either", ["needle"], [], true],
    ["either", [], ["needle"], true],
    [undefined, [], ["needle"], true],
    ["either", ["hay"], ["hay"], false],
  ] as const)("lines on side %s, added %j, removed %j: %s", (side, addedLines, removedLines, expected) => {
    const r = rule({ lines: side ? { pattern: "needle", side } : { pattern: "needle" } });
    expect(ruleFires(r, change("x", { addedLines: [...addedLines], removedLines: [...removedLines] }))).toBe(expected);
  });
  it("counts a rename into a rule's paths as added and out of them as deleted", () => {
    expect(ruleFires(rule({ paths: ["test/**"], when: "added" }), change("test/a.test.ts", { status: "R", oldPath: "old/a.test.ts" }))).toBe(true);
    expect(ruleFires(rule({ paths: ["test/**"], when: "added" }), change("test/b.test.ts", { status: "R", oldPath: "test/a.test.ts" }))).toBe(false);
    expect(ruleFires(rule({ paths: ["test/**"], when: "deleted" }), change("old/a.test.ts", { status: "R", oldPath: "test/a.test.ts" }))).toBe(true);
    expect(ruleFires(rule({ paths: ["test/**"], when: "deleted" }), change("test/b.test.ts", { status: "R", oldPath: "test/a.test.ts" }))).toBe(false);
  });
  it.each([
    [["x"], ["x"], false],
    [[], ["x"], true],
    [["x"], ["x", "x"], true],
    [["x", "x"], ["x"], false],
    [["y"], ["y"], false],
  ] as const)("net-removed with added %j and removed %j: %s", (addedLines, removedLines, expected) => {
    const r = rule({ lines: { pattern: "x", side: "net-removed" } });
    expect(ruleFires(r, change("f", { addedLines: [...addedLines], removedLines: [...removedLines] }))).toBe(expected);
  });
  it("applies a rule's regex flags", () => {
    expect(ruleFires(rule({ lines: { pattern: "retry" } }), change("f", { addedLines: ["maxRetry"] }))).toBe(false);
    expect(ruleFires(rule({ lines: { pattern: "retry", flags: "i" } }), change("f", { addedLines: ["maxRetry"] }))).toBe(true);
  });
  it("fires on a jsonKey when the file is renamed out of or into the rule's paths", () => {
    const r = rule({ paths: ["package.json"], jsonKey: "scripts" });
    const text = JSON.stringify({ scripts: { ci: "bash ci/run.sh" } });
    expect(ruleFires(r, change("package.json.bak", { status: "R", oldPath: "package.json", before: text, after: text }))).toBe(true);
    expect(ruleFires(r, change("package.json", { status: "R", oldPath: "other.json", before: text, after: text }))).toBe(true);
    expect(ruleFires(r, change("package.json", { status: "R", oldPath: "package.json", before: text, after: text }))).toBe(false);
  });
  it("fires on a jsonKey only if that key differs", () => {
    const r = rule({ jsonKey: "scripts" });
    const a = JSON.stringify({ scripts: { a: "1" }, name: "x" });
    expect(ruleFires(r, change("p.json", { before: a, after: JSON.stringify({ scripts: { a: "2" }, name: "x" }) }))).toBe(true);
    expect(ruleFires(r, change("p.json", { before: a, after: JSON.stringify({ scripts: { a: "1" }, name: "y" }) }))).toBe(false);
  });
  it("fires on a jsonKey when the file or the key appears or disappears", () => {
    const r = rule({ jsonKey: "scripts" });
    const withKey = JSON.stringify({ scripts: {} });
    expect(ruleFires(r, change("p.json", { status: "A", after: withKey }))).toBe(true);
    expect(ruleFires(r, change("p.json", { status: "D", before: withKey }))).toBe(true);
    expect(ruleFires(r, change("p.json", { before: "{}", after: withKey }))).toBe(true);
    expect(ruleFires(r, change("p.json", { status: "A", after: "{}" }))).toBe(false);
  });
  it("fires on a jsonKey when a side isn't valid JSON, since it can't prove the key is unchanged", () => {
    const r = rule({ jsonKey: "scripts" });
    expect(ruleFires(r, change("p.json", { before: JSON.stringify({ scripts: {} }), after: "{ broken" }))).toBe(true);
  });
  it("needs every condition to hold", () => {
    const r = rule({ paths: ["src/**"], when: "added", lines: { pattern: "x" } });
    expect(ruleFires(r, change("src/a.ts", { status: "A", addedLines: ["x"] }))).toBe(true);
    expect(ruleFires(r, change("src/a.ts", { status: "M", addedLines: ["x"] }))).toBe(false);
    expect(ruleFires(r, change("src/a.ts", { status: "A", addedLines: ["y"] }))).toBe(false);
    expect(ruleFires(r, change("lib/a.ts", { status: "A", addedLines: ["x"] }))).toBe(false);
  });
});

describe("rating changes", () => {
  it("rates no changes Low with nothing undecided", () => {
    expect(rateChanges(parseRules(rulesText), [])).toEqual({ ruleTier: "Low", reasons: [], files: [], undecided: [] });
  });
  it("groups a rule's files into one reason and sorts files by path", () => {
    const rating = rateChanges(rulesOf(rule({ id: "all" })), [change("b"), change("a", { status: "R", oldPath: "z" })]);
    expect(rating.reasons).toEqual([{ source: "rule", rule: "all", tier: "Medium", reason: "because", files: ["a", "b"] }]);
    expect(rating.files).toEqual([
      { path: "a", oldPath: "z", status: "R", tier: "Medium", rules: ["all"] },
      { path: "b", status: "M", tier: "Medium", rules: ["all"] },
    ]);
  });
  it("gives each file the highest tier of the rules that fired on it", () => {
    const rating = rateChanges(rulesOf(rule({ id: "low", tier: "Low" }), rule({ id: "high", tier: "High", paths: ["a"] })), [change("a"), change("b")]);
    expect(rating.files.map((f) => [f.path, f.tier, f.rules])).toEqual([
      ["a", "High", ["low", "high"]],
      ["b", "Low", ["low"]],
    ]);
  });
  it("sorts by code point, not locale, so output is the same everywhere", () => {
    const rating = rateChanges(rulesOf(rule({ paths: ["**"] })), [change("src/sync-a.ts"), change("src/Sync.ts"), change("src/_x.ts"), change("src/é.ts")]);
    expect(rating.files.map((f) => f.path)).toEqual(["src/Sync.ts", "src/_x.ts", "src/sync-a.ts", "src/é.ts"]);
    expect(byCodePoint("a", "a")).toBe(0);
  });
  it("sorts reasons by tier, then rule id", () => {
    const r = (rule: string, tier: "Low" | "Medium" | "High") => ({ source: "rule" as const, rule, tier, reason: "", files: [] });
    expect(sortReasons([r("b", "Low"), r("a", "Low"), r("c", "High"), r("d", "Medium")]).map((x) => x.rule)).toEqual(["c", "d", "a", "b"]);
  });
});

describe("rules file checks", () => {
  const ok = { id: "a", tier: "Low", reason: "r", paths: ["x"] };
  it.each([
    ["not json", /not valid JSON/],
    ["null", /must be a JSON object/],
    ["42", /must be a JSON object/],
    [JSON.stringify({ version: 2, rules: [ok] }), /unsupported risk rules version: 2/],
    [JSON.stringify({ version: 1 }), /no rules/],
    [JSON.stringify({ version: 1, rules: [] }), /no rules/],
    [JSON.stringify({ version: 1, rules: [null] }), /rule 1: missing id/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, id: "" }] }), /missing id/],
    [JSON.stringify({ version: 1, rules: [ok, ok] }), /rule 2 \(a\): duplicate id/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, tier: "Severe" }] }), /tier must be Low, Medium or High/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, reason: "" }] }), /missing reason/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, paths: [] }] }), /paths must be a non-empty list/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, paths: "x" }] }), /paths must be a non-empty list/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, paths: [1] }] }), /paths must be a non-empty list/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, when: "renamed" }] }), /when must be changed, added or deleted/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, lines: { pattern: "(" } }] }), /not a valid regular expression/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, lines: { pattern: "x", side: "both" } }] }), /lines.side must be added, removed, either or net-removed/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, jsonKey: 1 }] }), /jsonKey must be a string/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, lines: { pattern: "x", flags: "g" } }] }), /lines.flags may only use i, m, s and u/],
    [JSON.stringify({ version: 1, rules: [{ ...ok, lines: { pattern: "x", flags: 1 } }] }), /lines.flags may only use/],
    [JSON.stringify({ version: 1, rules: [ok], judgmentGuidance: "be careful" }), /judgmentGuidance must be a list of strings/],
    [JSON.stringify({ version: 1, rules: [ok], judgmentGuidance: [1] }), /judgmentGuidance must be a list of strings/],
  ])("rejects %s", (text, error) => {
    expect(() => parseRules(text)).toThrow(error);
  });
  it("accepts a minimal file, with no guidance", () => {
    expect(parseRules(JSON.stringify({ version: 1, rules: [ok] }))).toEqual({ version: 1, rules: [ok], judgmentGuidance: [] });
  });
  it("accepts the repo's own rules", () => {
    expect(parseRules(rulesText).rules.length).toBeGreaterThan(0);
  });
});

describe("judgment checks", () => {
  const rating = rateChanges(rulesOf(rule({ id: "ci", tier: "High", paths: ["ci/**"] })), [change("ci/run.sh"), change("src/new.ts", { status: "A" })]);
  const valid = { tier: "Low", files: ["src/new.ts"], reason: "a comment" };
  it.each([
    ["not json", /not valid JSON/],
    ["null", /must have a reasons list/],
    [JSON.stringify({}), /must have a reasons list/],
    [JSON.stringify({ reasons: "none" }), /must have a reasons list/],
    [JSON.stringify({ reasons: [null] }), /reason 1: tier must be/],
    [JSON.stringify({ reasons: [{ ...valid, tier: "Critical" }] }), /reason 1: tier must be/],
    [JSON.stringify({ reasons: [{ ...valid, reason: undefined }] }), /missing reason/],
    [JSON.stringify({ reasons: [valid, { ...valid, files: [] }] }), /reason 2: must name the files/],
    [JSON.stringify({ reasons: [{ ...valid, files: "src/new.ts" }] }), /must name the files/],
    [JSON.stringify({ reasons: [{ ...valid, files: [7] }] }), /7 is not a file changed on this branch/],
    [JSON.stringify({ reasons: [] }), /does not cover undecided files: src\/new.ts/],
  ])("rejects %s", (text, error) => {
    expect(() => parseJudgment(text, rating)).toThrow(error);
  });
  it("leaves the rule rating as it is without a judgment", () => {
    expect(applyJudgment(rating, undefined)).toEqual({ tier: "High", reasons: rating.reasons, files: rating.files });
  });
  it("accepts an empty judgment when nothing is undecided", () => {
    const decided = rateChanges(rulesOf(rule({})), [change("a")]);
    expect(applyJudgment(decided, parseJudgment(JSON.stringify({ reasons: [] }), decided)).tier).toBe("Medium");
  });
  it("raises only the files a reason names", () => {
    const two = rateChanges(rulesOf(rule({ paths: ["none"] })), [change("a"), change("b")]);
    const judgment = parseJudgment(JSON.stringify({ reasons: [{ tier: "High", files: ["a"], reason: "x" }, { tier: "Low", files: ["b"], reason: "y" }] }), two);
    expect(applyJudgment(two, judgment).files.map((f) => [f.path, f.tier])).toEqual([
      ["a", "High"],
      ["b", "Low"],
    ]);
  });
});

const repos: string[] = [];
afterEach(() => {
  for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Lab", "-c", "user.email=lab@example.com", "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" });
}
function write(cwd: string, path: string, text: string): void {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
}
function newRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "assess-units-"));
  repos.push(dir);
  git(dir, "init", "-q", "-b", "main");
  for (const [path, text] of Object.entries(files)) write(dir, path, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  git(dir, "checkout", "-qb", "feature");
  return dir;
}
function commitAll(dir: string): void {
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "change");
}

describe("reading changes from git", () => {
  it("lists added, modified, deleted and renamed files with their changed lines", () => {
    const body = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const dir = newRepo({ "keep.ts": "a\nb\n", "gone.ts": "bye\n", "old/name.ts": `${body}\n`, "p.json": '{"scripts":{}}\n' });
    write(dir, "keep.ts", "a\nc\n");
    rmSync(join(dir, "gone.ts"));
    mkdirSync(join(dir, "new"));
    git(dir, "mv", "old/name.ts", "new/name.ts");
    write(dir, "new/name.ts", `${body}\nline added\n`);
    write(dir, "added.ts", "hello\n");
    write(dir, "p.json", '{"scripts":{"x":"y"}}\n');
    write(dir, "with space.md", "x\n");
    commitAll(dir);

    const changes = listChanges(dir, git(dir, "rev-parse", "main").trim(), git(dir, "rev-parse", "HEAD").trim());
    const byPath = Object.fromEntries(changes.map((c) => [c.path, c]));
    expect(Object.keys(byPath).sort()).toEqual(["added.ts", "gone.ts", "keep.ts", "new/name.ts", "p.json", "with space.md"]);
    expect(byPath["keep.ts"]).toMatchObject({ status: "M", addedLines: ["c"], removedLines: ["b"] });
    expect(byPath["gone.ts"]).toMatchObject({ status: "D", addedLines: [], removedLines: ["bye"] });
    expect(byPath["added.ts"]).toMatchObject({ status: "A", addedLines: ["hello"] });
    expect(byPath["new/name.ts"]).toMatchObject({ status: "R", oldPath: "old/name.ts", addedLines: ["line added"], removedLines: [] });
    expect(byPath["p.json"]).toMatchObject({ before: '{"scripts":{}}\n', after: '{"scripts":{"x":"y"}}\n' });
    expect(byPath["keep.ts"]?.before).toBeUndefined();
    expect(byPath["with space.md"]).toMatchObject({ status: "A" });
  });

  it("treats file names as literal paths, not patterns", () => {
    const dir = newRepo({ "src/[id].ts": "a\n", "src/i.ts": "a\n" });
    write(dir, "src/[id].ts", "b\n");
    write(dir, "src/i.ts", "Date.now();\n");
    commitAll(dir);
    const byPath = Object.fromEntries(listChanges(dir, "main", "HEAD").map((c) => [c.path, c]));
    expect(byPath["src/[id].ts"]?.addedLines).toEqual(["b"]);
    expect(byPath["src/i.ts"]?.addedLines).toEqual(["Date.now();"]);
  });

  it("reads both sides of a JSON file renamed to another name", () => {
    const dir = newRepo({ "package.json": '{"scripts":{"ci":"x"},"name":"a","description":"long enough to keep the rename detected"}\n' });
    git(dir, "mv", "package.json", "package.json.bak");
    commitAll(dir);
    const [c] = listChanges(dir, "main", "HEAD");
    expect(c).toMatchObject({ status: "R", oldPath: "package.json", path: "package.json.bak" });
    expect(c?.before).toContain('"ci":"x"');
    expect(c?.after).toContain('"ci":"x"');
  });

  it("keeps lines that look like diff headers", () => {
    const dir = newRepo({ "a.txt": "x\n" });
    write(dir, "a.txt", "x\n++ plus\n-- minus\n");
    commitAll(dir);
    write(dir, "a.txt", "x\n++ plus\n");
    commitAll(dir);
    const [first] = listChanges(dir, "main", "HEAD~1");
    expect(first?.addedLines).toEqual(["++ plus", "-- minus"]);
    const [second] = listChanges(dir, "HEAD~1", "HEAD");
    expect(second?.removedLines).toEqual(["-- minus"]);
  });

  it("reads a file at a commit, or nothing if it isn't there", () => {
    const dir = newRepo({ "a.txt": "x\n" });
    expect(readAtCommit(dir, "main", "a.txt")).toBe("x\n");
    expect(readAtCommit(dir, "main", "missing.txt")).toBeUndefined();
  });

  it("resolves refs and the merge base, and fails on unknown refs", () => {
    const dir = newRepo({ "a.txt": "x\n" });
    write(dir, "a.txt", "y\n");
    commitAll(dir);
    const main = resolveCommit(dir, "main");
    expect(main).toMatch(/^[0-9a-f]{40}$/);
    expect(mergeBase(dir, main, resolveCommit(dir, "feature"))).toBe(main);
    expect(() => resolveCommit(dir, "nope")).toThrow(/git rev-parse/);
    expect(() => mergeBase(dir, "nope", "main")).toThrow(/git merge-base .* failed/);
  });
});

describe("command-line arguments", () => {
  it("defaults to HEAD against main", () => {
    expect(parseArgs([])).toEqual({ ok: true, args: { help: false, branch: "HEAD", base: "main", judgmentFile: undefined, outputFile: undefined, failAt: undefined, requireJudgment: false } });
  });
  it("takes every option as --name value or --name=value", () => {
    const spaced = parseArgs(["--branch", "b", "--base", "dev", "--judgment", "j.json", "--output", "o.json", "--fail-at", "medium", "--require-judgment"]);
    const joined = parseArgs(["--branch=b", "--base=dev", "--judgment=j.json", "--output=o.json", "--fail-at=MEDIUM", "--require-judgment"]);
    const expected = { ok: true, args: { help: false, branch: "b", base: "dev", judgmentFile: "j.json", outputFile: "o.json", failAt: "Medium", requireJudgment: true } };
    expect(spaced).toEqual(expected);
    expect(joined).toEqual(expected);
  });
  it.each([
    [["--branch"], "--branch needs a value"],
    [["--branch="], "--branch needs a value"],
    [["--branch", "--base", "main"], "--branch needs a value"],
    [["--fail-at", "Critical"], "--fail-at must be Low, Medium or High"],
    [["-b", "x"], "Unknown argument: -b"],
    [["feature"], "Unknown argument: feature"],
    [["--help=yes"], "Unknown argument: --help=yes"],
    [["--criteria", "x.json"], "Unknown argument: --criteria"],
  ])("rejects %j", (argv, error) => {
    expect(parseArgs(argv)).toEqual({ ok: false, error });
  });
  it("sees --help", () => {
    expect(parseArgs(["--help"])).toMatchObject({ ok: true, args: { help: true } });
  });
});

describe("the assess command", () => {
  function ratedRepo(): string {
    const dir = newRepo({ [RULES_PATH]: rulesText, "ci/run.sh": "x\n", "src/a.ts": "a\n" });
    write(dir, "src/sync/x.ts", "x\n");
    commitAll(dir);
    return dir;
  }

  it("prints help and exits 0", () => {
    expect(runCli(["--help"], "/")).toEqual({ exitCode: EXIT.rated, stdout: `${USAGE}\n`, stderr: "" });
  });
  it("exits 3 with the usage on bad arguments", () => {
    const result = runCli(["--nope"], "/");
    expect(result.exitCode).toBe(EXIT.usage);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unknown argument: --nope");
    expect(result.stderr).toContain("Usage:");
  });
  it("prints JSON on stdout and a summary on stderr", () => {
    const dir = ratedRepo();
    const result = runCli([], dir);
    expect(result.exitCode).toBe(EXIT.rated);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "rated", tier: "Medium", judgment: "not-needed", branch: { ref: "HEAD" }, base: { ref: "main" } });
    expect(result.stderr).toMatch(/^Risk: Medium \(HEAD against main/);
  });
  it("writes --output relative to the repo, making folders as needed", () => {
    const dir = ratedRepo();
    const result = runCli(["--output", "var/assess/x/risk.json"], dir);
    expect(readFileSync(join(dir, "var/assess/x/risk.json"), "utf8")).toBe(result.stdout);
  });
  it("writes --output even when it can't rate, so a workflow finds the error", () => {
    const dir = ratedRepo();
    const result = runCli(["--branch", "nope", "--output", "out/risk.json"], dir);
    expect(result.exitCode).toBe(EXIT.couldNotRate);
    expect(JSON.parse(readFileSync(join(dir, "out/risk.json"), "utf8"))).toMatchObject({ status: "error" });
  });
  it("reads a judgment file relative to the repo", () => {
    const dir = newRepo({ [RULES_PATH]: rulesText, "a.txt": "x\n" });
    write(dir, "src/new.ts", "x\n");
    commitAll(dir);
    write(dir, "var/j.json", JSON.stringify({ reasons: [{ tier: "Medium", files: ["src/new.ts"], reason: "New sync path" }] }));
    const result = runCli(["--judgment", "var/j.json", "--fail-at", "Medium"], dir);
    expect(result.exitCode).toBe(EXIT.atOrAboveFailAt);
    expect(JSON.parse(result.stdout)).toMatchObject({ tier: "Medium", judgment: "applied" });
  });
  it("exits 2 when the judgment file can't be read, and still writes --output", () => {
    const dir = ratedRepo();
    const result = runCli(["--judgment", "missing.json", "--output", "out.json"], dir);
    expect(result.exitCode).toBe(EXIT.couldNotRate);
    expect(JSON.parse(result.stdout)).toEqual({ schemaVersion: 1, status: "error", error: "can't read judgment file missing.json", branch: { ref: "HEAD" }, base: { ref: "main" } });
    expect(result.stderr).toBe("Could not rate HEAD: can't read judgment file missing.json\n");
    expect(readFileSync(join(dir, "out.json"), "utf8")).toBe(result.stdout);
  });
  it("exits 2, never 1, on an unexpected failure such as an unwritable --output", () => {
    const dir = ratedRepo();
    mkdirSync(join(dir, "var/assess"), { recursive: true });
    const result = runCli(["--output", "var/assess"], dir);
    expect(result.exitCode).toBe(EXIT.couldNotRate);
    expect(JSON.parse(result.stdout)).toMatchObject({ schemaVersion: 1, status: "error", error: expect.stringMatching(/^unexpected failure: .*EISDIR/) });
    expect(result.stderr).toMatch(/^Could not rate: /);
  });
  it("exits 2 when the folder is not a git repository", () => {
    expect(runCli(["--branch", "x"], "/nonexistent-dir-for-assess-test").exitCode).toBe(EXIT.couldNotRate);
  });
  it("runs as npm run assess, with the same exit codes", () => {
    const dir = ratedRepo();
    const script = new URL("../scripts/assess-risk.ts", import.meta.url).pathname;
    const tsx = new URL("../node_modules/.bin/tsx", import.meta.url).pathname;
    const run = (...args: string[]) => {
      try {
        return { code: 0, out: execFileSync(tsx, [script, ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
      } catch (error) {
        return { code: (error as { status: number }).status, out: (error as { stdout: string }).stdout };
      }
    };
    expect(run().code).toBe(EXIT.rated);
    expect(JSON.parse(run().out)).toMatchObject({ tier: "Medium" });
    expect(run("--fail-at", "Medium").code).toBe(EXIT.atOrAboveFailAt);
    expect(run("--branch", "nope").code).toBe(EXIT.couldNotRate);
    expect(run("--bogus").code).toBe(EXIT.usage);
  }, 30_000);
});

describe("the summary", () => {
  const rated = (extra: Partial<RiskAssessment>): AssessOutcome => ({
    exitCode: 0,
    result: {
      schemaVersion: 1,
      status: "rated",
      tier: "High",
      ruleTier: "High",
      judgment: "not-needed",
      branch: { ref: "b", commit: "1" },
      base: { ref: "main", commit: "2" },
      mergeBase: "2",
      criteria: { path: RULES_PATH, commit: "2" },
      reasons: [],
      files: [],
      undecided: [],
      judgmentGuidance: [],
      ...extra,
    },
  });
  it("names the error when it can't rate", () => {
    expect(summarize({ exitCode: 2, result: { schemaVersion: 1, status: "error", error: "boom", branch: { ref: "b" }, base: { ref: "main" } } })).toBe("Could not rate b: boom");
  });
  it("lists rule and judgment reasons with their files", () => {
    const text = summarize(
      rated({
        reasons: [
          { source: "rule", rule: "guardrail-ci-and-hooks", tier: "High", reason: "CI", files: ["ci/run.sh"] },
          { source: "model", rule: "model", tier: "Low", reason: "Comment only", files: ["a.ts", "b.ts"] },
        ],
        files: [{ path: "ci/run.sh", status: "M", tier: "High", rules: ["guardrail-ci-and-hooks"] }],
      }),
    );
    expect(text).toBe(
      ["Risk: High (b against main, rules from main:gates/risk-rules.json)", "  High   guardrail-ci-and-hooks: CI [ci/run.sh]", "  Low    judgment: Comment only [a.ts, b.ts]"].join("\n"),
    );
  });
  it("says when files still need a judgment", () => {
    expect(summarize(rated({ judgment: "pending", undecided: ["x.ts"], files: [{ path: "x.ts", status: "A", tier: "Low", rules: [] }] }))).toContain("Needs judgment: no rule decided x.ts");
  });
  it("says when there are no changes", () => {
    expect(summarize(rated({ tier: "Low" }))).toContain("No changes.");
  });
});
