/**
 * The lights-out workflow's gates (.claude/workflows/lights-out.js). Every
 * gate is decided here, in code, from exit codes and files; no model is asked
 * whether a stage passed. The workflow can't run commands itself, so a small
 * agent runs `npm run -s gate -- <check> ...` and hands back what it printed.
 *
 *   npm run -s gate -- prepare   --ticket ENG-118 --base main --attempt 1
 *   npm run -s gate -- spec      --ticket ENG-118 --base main --attempt 1
 *   npm run -s gate -- implement --ticket ENG-118 --base main --attempt 2
 *   npm run -s gate -- assess    --ticket ENG-118 --base main --attempt 1 [--precheck]
 *   npm run -s gate -- prove     --ticket ENG-118 --base main --attempt 1 --tier Medium [--precheck]
 *   npm run -s gate -- stop      --ticket ENG-118 --base main --stage implement [--problems <hex>]
 *
 * Only the last gate (prove) runs the full checks, scaled by risk tier; the
 * earlier gates are cheap (implement: a commit was made and its git hooks
 * passed; the proof writer runs the CI checks at the branch head). Every result carries the minutes since prepare
 * started the run, so the agents can pace themselves against the run's budget.
 *
 * Prints one line of JSON ({ check, status, failures, facts }) and exits 0 on
 * pass, 1 on fail, 2 when it can't run. Every result is appended to
 * var/lights-out/<ticket>/gate-log.jsonl, and var/lights-out/<ticket>/gates.json
 * holds the per-stage summary the PR proof writer reads (--gate-history).
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseCriteria } from "../pr-proof/criteria.js";

export const CHECKS = ["prepare", "spec", "implement", "assess", "prove", "stop"] as const;
export type Check = (typeof CHECKS)[number];
export const TIERS = ["Low", "Medium", "High"] as const;
export type Tier = (typeof TIERS)[number];

/** The spec-writing skill's limit (and its eval's spec-brief grader). */
export const SPEC_MAX_CHARS = 8000;

/**
 * Paths a lights-out run may not change: the stand-ins and trainer material,
 * the workflow and its agents, and every guardrail the run is judged by
 * (hooks, CI, settings, gates, the scripts that rate and prove it, the test
 * and type-check config). The guard hook blocks writes to them; this list is
 * the backstop, checked against the branch's diff and the working tree.
 */
export const GUARDED = [
  "fakes/",
  "trainer/",
  "demo/",
  ".claude/",
  ".claude-plugin/",
  ".githooks/",
  ".github/",
  ".gitattributes",
  ".npmrc",
  ".mcp.json",
  "ci/",
  "gates/",
  "scripts/",
  "lab/",
  "CLAUDE.md",
  "CLAUDE.local.md",
  "CODEOWNERS",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "vitest.config.ts",
];

export function isGuarded(path: string, ticketDir?: string): boolean {
  const p = path.replace(/^\.\//, "");
  if (ticketDir && p === `${ticketDir}/intent.md`) return true;
  if (/(^|\/)CLAUDE(\.local)?\.md$/.test(p)) return true;
  return GUARDED.some((g) => (g.endsWith("/") ? p.startsWith(g) : p === g));
}

export interface Result {
  check: Check;
  ticket: string;
  attempt: number;
  precheck: boolean;
  status: "pass" | "fail" | "error";
  failures: string[];
  facts: Record<string, unknown>;
}

export interface Options {
  check: Check;
  ticket: string;
  base: string;
  attempt: number;
  precheck: boolean;
  tier?: Tier;
  stage?: string;
  /** Problems the agents reported (environment or task), as hex of UTF-8 JSON, for the stop report. */
  problems?: string[];
}

/** Runs a command; tests swap it for a fake so they don't run the real suite. */
export type Runner = (command: string, args: string[], cwd: string) => { code: number; output: string };

export const realRunner: Runner = (command, args, cwd) => {
  const r = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...gitEnv(), FORCE_COLOR: "0" } });
  return { code: r.status ?? 1, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,127}$/;

export function parseArgs(argv: string[]): Options {
  const [check, ...rest] = argv;
  if (!CHECKS.includes(check as Check)) throw new Error(`First argument must be one of: ${CHECKS.join(", ")}`);
  const o: Partial<Options> & { check: Check } = { check: check as Check, base: "main", attempt: 1, precheck: false };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!;
    const value = () => {
      const v = rest[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
      return v;
    };
    switch (flag) {
      case "--ticket": o.ticket = value(); break;
      case "--base": o.base = value(); break;
      case "--attempt": o.attempt = Number(value()); break;
      case "--tier": {
        const v = value();
        o.tier = TIERS.find((t) => t.toLowerCase() === v.toLowerCase());
        if (!o.tier) throw new Error("--tier must be Low, Medium or High");
        break;
      }
      case "--stage": o.stage = value(); break;
      case "--problems": o.problems = decodeProblems(value()); break;
      case "--precheck": o.precheck = true; break;
      default: throw new Error(`Unknown argument: ${flag}`);
    }
  }
  if (!o.ticket || !SAFE_NAME.test(o.ticket)) throw new Error("--ticket is required (letters, digits, '.', '_' or '-')");
  if (!SAFE_REF.test(o.base!) || o.base!.includes("..")) throw new Error("--base must be a branch name");
  if (!Number.isInteger(o.attempt) || o.attempt! < 1) throw new Error("--attempt must be a whole number from 1");
  if (o.check === "prove" && !o.tier) throw new Error("prove needs --tier");
  if (o.check === "stop" && !o.stage) throw new Error("stop needs --stage");
  return o as Options;
}

/** The workflow passes free text through a command line that allows no quotes, so it sends hex. */
export function decodeProblems(hex: string): string[] {
  if (!/^([0-9a-f]{2})*$/i.test(hex)) throw new Error("--problems must be hex");
  const parsed: unknown = JSON.parse(Buffer.from(hex, "hex").toString("utf8"));
  if (!Array.isArray(parsed)) throw new Error("--problems must encode a JSON list");
  return parsed.map(String);
}

// ---------- git ----------

/** Without git's per-command variables: a git hook sets GIT_INDEX_FILE and friends, which would point git at another repo. */
export function gitEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|INDEX_FILE|WORK_TREE|PREFIX|OBJECT_DIRECTORY|COMMON_DIR)$/.test(k)));
}

function git(cwd: string, args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: gitEnv() });
  if (r.status !== 0) throw new GateError(`git ${args.join(" ")} failed: ${(r.stderr ?? "").trim()}`);
  return r.stdout;
}

function tryGit(cwd: string, args: string[]): string | undefined {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: gitEnv() });
  return r.status === 0 ? r.stdout : undefined;
}

class GateError extends Error {}

export function branchFor(ticket: string): string {
  return `lights-out/${ticket.toLowerCase()}`;
}

/** The intent folder as it is spelled on the base (intent/ENG-118 or intent/eng-118). */
export function ticketDir(cwd: string, base: string, ticket: string): string | undefined {
  const names = tryGit(cwd, ["ls-tree", "--name-only", `${base}:intent`]);
  const found = names?.split("\n").find((n) => n.toLowerCase() === ticket.toLowerCase());
  return found ? `intent/${found}` : undefined;
}

/** Uncommitted changes, untracked files included (var/ and node_modules/ are ignored by git). */
function dirtyFiles(cwd: string): string[] {
  return git(cwd, ["status", "--porcelain", "--untracked-files=all"])
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3).replace(/^.* -> /, "").replace(/^"(.*)"$/, "$1"));
}

function changedSince(cwd: string, from: string): string[] {
  return git(cwd, ["diff", "--name-only", "--no-renames", from, "HEAD"]).split("\n").filter(Boolean);
}

interface Ctx {
  cwd: string;
  o: Options;
  dir: string;
  branch: string;
  run: Runner;
  failures: string[];
  facts: Record<string, unknown>;
}

/**
 * What must hold after prepare, whatever the stage: on the run's branch, the
 * reviewed intent unchanged, and nothing guarded changed (committed or not).
 */
function invariants(c: Ctx): string {
  const current = git(c.cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  if (current !== c.branch) throw new GateError(`Not on the run's branch: on ${current}, expected ${c.branch}. Switch back with git switch ${c.branch}.`);
  const mergeBase = git(c.cwd, ["merge-base", c.o.base, "HEAD"]).trim();
  const committed = changedSince(c.cwd, mergeBase);
  const dirty = dirtyFiles(c.cwd);
  const guarded = [...new Set([...committed, ...dirty].filter((p) => isGuarded(p, c.dir)))];
  if (guarded.length > 0) c.failures.push(`Changes files a lights-out run may not change: ${guarded.join(", ")}. Put them back as they are on ${c.o.base}.`);
  c.facts.head = git(c.cwd, ["rev-parse", "--short", "HEAD"]).trim();
  c.facts.mergeBase = mergeBase.slice(0, 7);
  return mergeBase;
}

function requireClean(c: Ctx): void {
  const dirty = dirtyFiles(c.cwd);
  if (dirty.length > 0) c.failures.push(`Uncommitted changes (commit them or remove them): ${dirty.slice(0, 20).join(", ")}${dirty.length > 20 ? ", ..." : ""}`);
}

function tail(text: string, lines: number): string {
  return text.trimEnd().split("\n").slice(-lines).join("\n");
}

// ---------- checks ----------

function prepare(c: Ctx): void {
  const baseCommit = tryGit(c.cwd, ["rev-parse", "--verify", "--quiet", `${c.o.base}^{commit}`])?.trim();
  if (!baseCommit) throw new GateError(`Base branch ${c.o.base} not found.`);
  if (!c.dir) {
    c.failures.push(`No reviewed intent: intent/${c.o.ticket}/intent.md is not committed on ${c.o.base}. A human writes and reviews the intent first; this run never writes one.`);
    return;
  }
  const current = git(c.cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  if (current !== c.branch) {
    const dirty = dirtyFiles(c.cwd);
    if (dirty.length > 0) {
      c.failures.push(`The working tree has uncommitted changes, so the run can't switch to ${c.branch}: ${dirty.slice(0, 10).join(", ")}`);
      return;
    }
    const exists = tryGit(c.cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${c.branch}`]) !== undefined;
    git(c.cwd, exists ? ["switch", c.branch] : ["switch", "-c", c.branch, c.o.base]);
    c.facts.created = !exists;
  }
  clearRunFiles(c);
  c.facts.branch = c.branch;
  c.facts.base = c.o.base;
  c.facts.intent = `${c.dir}/intent.md`;
  invariants(c);
}

/**
 * A new run starts without an earlier run's outputs: a stale judgment, risk rating,
 * exploration record or proof map would be read as this run's. The gate log stays
 * (history is per run, from the last prepare).
 */
function clearRunFiles(c: Ctx): void {
  const { risk, judgment } = assessDir(c.o.ticket, c.branch);
  const ticket = c.dir.slice("intent/".length);
  const stale = [dirname(judgment), risk, explorationPath(c.o.ticket), join("var", "lights-out", c.o.ticket, "needs-human.md"), join("var", "pr-proof", ticket), join("var", "explore", c.o.ticket)];
  for (const p of stale) rmSync(join(c.cwd, p), { recursive: true, force: true });
  c.facts.cleared = stale;
}

function spec(c: Ctx): void {
  invariants(c);
  requireClean(c);
  const path = `${c.dir}/spec.md`;
  const text = tryGit(c.cwd, ["show", `HEAD:${path}`]);
  if (text === undefined) {
    c.failures.push(`${path} is not committed on ${c.branch}.`);
    return;
  }
  c.facts.spec = path;
  c.facts.specChars = text.length;
  if (text.length > SPEC_MAX_CHARS) c.failures.push(`${path} is ${text.length} characters; keep it under ${SPEC_MAX_CHARS}.`);
  const criteria = parseCriteria(text);
  c.facts.criteria = criteria.map((k) => k.id);
  if (criteria.length === 0) c.failures.push(`${path} has no acceptance criteria the proof writer can read: add a heading with "Acceptance criteria" and a list under it.`);
  const unnamed = criteria.filter((k) => k.idProblem).map((k) => `${k.id} (${k.idProblem})`);
  if (unnamed.length > 0) c.failures.push(`Give every acceptance criterion its own id (AC1, AC2, ...) so tests can name it: ${unnamed.join(", ")}.`);
}

function implement(c: Ctx): void {
  const mergeBase = invariants(c);
  requireClean(c);
  const code = changedSince(c.cwd, mergeBase).filter((p) => !p.startsWith(`${c.dir}/`));
  c.facts.changed = code;
  if (code.length === 0) c.failures.push(`Nothing implemented: the branch changes nothing outside ${c.dir}/.`);
  if (!code.some((p) => /^test\/.*\.test\.ts$/.test(p))) c.failures.push("The branch adds or changes no tests (test/*.test.ts).");
  hooksInstalled(c);
}

/**
 * "A commit was made and its hooks passed": a commit exists only if the pre-commit
 * hook passed, and the guard blocks --no-verify, so this gate checks that the hooks
 * are installed. It doesn't run the checks: the prove gate's proof writer runs them
 * once, at the branch head.
 */
function hooksInstalled(c: Ctx): void {
  const path = tryGit(c.cwd, ["config", "--get", "core.hooksPath"])?.trim();
  c.facts.hooksPath = path ?? null;
  if (path !== ".githooks") c.failures.push(`The git hooks aren't installed (core.hooksPath is ${path ?? "unset"}), so commits weren't checked. This is an environment problem: run npm run hooks, then relaunch.`);
}

export function assessDir(ticket: string, branch: string): { risk: string; judgment: string } {
  return {
    risk: join("var", "lights-out", ticket, "risk.json"),
    // Where the risk-assessment skill writes its judgment for this branch.
    judgment: join("var", "assess", branch.replaceAll("/", "-"), "judgment.json"),
  };
}

/**
 * Rates the branch with the assessor from a checkout of the base, so a branch
 * that edits the assessor can't rate itself (docs/risk-assessment.md, Known limits).
 */
function assess(c: Ctx): void {
  invariants(c);
  requireClean(c);
  const { risk, judgment } = assessDir(c.o.ticket, c.branch);
  const checkout = join("var", "lights-out", c.o.ticket, "base-checkout");
  tryGit(c.cwd, ["worktree", "remove", "--force", checkout]);
  rmSync(join(c.cwd, checkout), { recursive: true, force: true });
  tryGit(c.cwd, ["worktree", "prune"]);
  git(c.cwd, ["worktree", "add", "--detach", "--quiet", checkout, c.o.base]);
  try {
    const args = ["--import", "tsx", join(checkout, "scripts", "assess-risk.ts"), "--branch", c.branch, "--base", c.o.base, "--output", risk, "--require-judgment"];
    if (existsSync(join(c.cwd, judgment))) args.push("--judgment", judgment);
    const r = c.run("node", args, c.cwd);
    let rated: { status?: string; tier?: string; judgment?: string; undecided?: string[]; error?: string; reasons?: unknown[] } = {};
    try {
      rated = JSON.parse(readFileSync(join(c.cwd, risk), "utf8"));
    } catch {
      // reported below
    }
    c.facts.risk = risk;
    c.facts.tier = rated.tier;
    c.facts.judgment = rated.judgment;
    c.facts.undecided = rated.undecided ?? [];
    if (r.code === 4) c.failures.push(`Files no rule decided need a judgment in ${judgment}: ${(rated.undecided ?? []).join(", ")}`);
    else if (r.code !== 0 || rated.status !== "rated") c.failures.push(`Could not rate the branch (exit ${r.code}): ${rated.error ?? tail(r.output, 10)}`);
  } finally {
    tryGit(c.cwd, ["worktree", "remove", "--force", checkout]);
  }
}

/** Scenario names, from `npm run scenario list`. */
function scenarioNames(c: Ctx): string[] {
  const r = c.run("node", ["--import", "tsx", "src/cli.ts", "list"], c.cwd);
  return r.output.split("\n").map((l) => l.trim().split(/\s+/)[0] ?? "").filter((n) => SAFE_NAME.test(n));
}

export function explorationPath(ticket: string): string {
  return join("var", "lights-out", ticket, "exploration.md");
}

/**
 * The one full check, scaled by risk tier. Low: the proof writer only (its run at
 * the branch head is the test run). Medium and High: every scenario too, and an
 * exploration record. Passes only if every criterion has a proving test or a record.
 */
function prove(c: Ctx): void {
  invariants(c);
  requireClean(c);
  const tier = c.o.tier!;
  c.facts.tier = tier;
  const scenarios: string[] = [];
  if (tier !== "Low") {
    const ran: Record<string, string> = {};
    for (const name of scenarioNames(c)) {
      const r = c.run("node", ["--import", "tsx", "src/cli.ts", name], c.cwd);
      ran[name] = r.code === 0 ? "pass" : "fail";
      if (r.code === 0) scenarios.push(name);
      else c.failures.push(`Scenario ${name} failed:\n${tail(r.output, 15)}`);
    }
    c.facts.scenarios = ran;
    if (Object.keys(ran).length === 0) c.failures.push("No scenarios found (npm run scenario list).");
    const record = explorationPath(c.o.ticket);
    c.facts.exploration = existsSync(join(c.cwd, record)) ? record : null;
    if (!c.facts.exploration) c.failures.push(`A ${tier} branch needs an exploration record at ${record}.`);
  }
  const ticket = c.dir.slice("intent/".length);
  const args = ["--import", "tsx", "scripts/pr-proof/main.ts", "--ticket", ticket, "--base", c.o.base, "--gate-history", join("var", "lights-out", c.o.ticket, "gates.json"), "--require-proof"];
  const { risk } = assessDir(c.o.ticket, c.branch);
  if (existsSync(join(c.cwd, risk))) args.push("--risk", risk);
  if (existsSync(join(c.cwd, explorationPath(c.o.ticket)))) args.push("--exploration", explorationPath(c.o.ticket));
  for (const name of scenarios) args.push("--scenario", name);
  // The gate history pr-proof prints is written before this check's own entry, so add prove as "this report".
  const history = summarise(readLog(c.cwd, c.o.ticket)).filter((g) => g.stage !== "prove");
  const proveRuns = readLog(c.cwd, c.o.ticket).filter((e) => e.check === "prove" && !(e.precheck && e.status !== "pass")).length + 1;
  mkdirSync(join(c.cwd, "var", "lights-out", c.o.ticket), { recursive: true });
  writeFileSync(join(c.cwd, "var", "lights-out", c.o.ticket, "gates.json"), `${JSON.stringify({ stages: [...history, { stage: "prove", attempts: proveRuns, status: "this report" }] }, null, 2)}\n`);
  const r = c.run("node", args, c.cwd);
  const pr = join("var", "pr-proof", ticket, "pr.md");
  c.facts.pr = existsSync(join(c.cwd, pr)) ? pr : null;
  const evidence = readEvidence(join(c.cwd, "var", "pr-proof", ticket, "evidence.json"));
  const unproven = evidence.unproven;
  c.facts.unproven = unproven;
  c.facts.ci = evidence.ci;
  // The proof writer runs the CI checks at the branch head; a proof over a failing build is no proof.
  if (r.code !== 2 && evidence.ci !== "pass") c.failures.push(`CI checks at the branch head did not pass: ${evidence.ciFailed.join(", ") || evidence.ci}.`);
  // "Load failure only" doesn't count: the test fails without the change only because its new import is gone.
  if (r.code === 1 || unproven.length > 0) {
    const loadOnly = unproven.filter((u) => u.includes("load-only"));
    c.failures.push(
      `Criteria without a proving test or record: ${unproven.join(", ") || "(see the PR's table)"}.` +
        (loadOnly.length
          ? " load-only means the test fails without the change only because its file no longer loads (it imports a new module). Test the behaviour through code that exists on the base (createLabEnvironment, the webhook handler, the worker), so the test still loads with the change reverted and fails on the behaviour."
          : ""),
    );
  }
  else if (r.code !== 0) c.failures.push(`The proof writer could not run (exit ${r.code}):\n${tail(r.output, 15)}`);
}

function readEvidence(path: string): { unproven: string[]; ci: string; ciFailed: string[] } {
  try {
    const evidence = JSON.parse(readFileSync(path, "utf8")) as {
      criteria?: Array<{ id: string; status: string }>;
      ci?: { state?: string; status?: string; steps?: Array<{ step: string; status: string }> };
    };
    return {
      unproven: (evidence.criteria ?? []).filter((k) => !["proven", "record-only"].includes(k.status)).map((k) => `${k.id} (${k.status})`),
      ci: evidence.ci?.state === "read" ? String(evidence.ci.status) : `not run (${evidence.ci?.state ?? "missing"})`,
      ciFailed: (evidence.ci?.steps ?? []).filter((st) => st.status !== "pass").map((st) => st.step),
    };
  } catch {
    return { unproven: [], ci: "not run (no evidence.json)", ciFailed: [] };
  }
}

// ---------- history ----------

interface LogEntry {
  check: Check;
  attempt: number;
  precheck: boolean;
  status: Result["status"];
  failures: string[];
}

function logPath(cwd: string, ticket: string): string {
  return join(cwd, "var", "lights-out", ticket, "gate-log.jsonl");
}

/** This run's entries: everything since the last prepare. */
export function readLog(cwd: string, ticket: string): LogEntry[] {
  const path = logPath(cwd, ticket);
  if (!existsSync(path)) return [];
  const entries = readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as LogEntry);
  const start = entries.map((e) => e.check).lastIndexOf("prepare");
  return start < 0 ? entries : entries.slice(start);
}

/**
 * One row per stage for the PR (pr-proof --gate-history): attempts, last status
 * and why it failed. A precheck that failed only means the stage had work to
 * do, so it isn't counted as an attempt.
 */
export function summarise(entries: LogEntry[]): Array<{ stage: string; attempts: number; status: string; reason?: string }> {
  const rows = new Map<string, { stage: string; attempts: number; status: string; reason?: string }>();
  const failed = new Map<string, number>();
  for (const e of entries) {
    if (e.check === "stop" || (e.precheck && e.status !== "pass")) continue;
    const row = rows.get(e.check) ?? { stage: e.check, attempts: 0, status: e.status };
    row.attempts += 1;
    row.status = e.status;
    if (e.status !== "pass") failed.set(e.check, (failed.get(e.check) ?? 0) + 1);
    const fails = failed.get(e.check) ?? 0;
    if (e.status !== "pass") row.reason = e.failures.join(" ").slice(0, 300);
    else if (fails > 0) row.reason = `passed after ${fails} failed ${fails === 1 ? "attempt" : "attempts"}`;
    // Passed every time: a later stage ran it again (fixing exploration finds), not a retry.
    else if (row.attempts > 1) row.reason = `ran ${row.attempts} times, passed each time`;
    else delete row.reason;
    rows.set(e.check, row);
  }
  return [...rows.values()];
}

/** The needs-a-human report: what failed at each attempt of the stage that stopped, and how to carry on. */
export function stopReport(entries: LogEntry[], ticket: string, stage: string, branch: string, problems: string[] = []): string {
  const tries = entries.filter((e) => e.check === stage && !(e.precheck && e.status !== "pass"));
  const lines = [
    `# Lights-out run stopped: ${ticket}, ${stage}`,
    "",
    `The ${stage} gate failed ${tries.filter((t) => t.status !== "pass").length} times, so the run stopped for a human. Branch: \`${branch}\`.`,
    "",
    "## What failed",
    "",
    ...tries.flatMap((t) => [`### Attempt ${t.attempt}: ${t.status}`, "", ...t.failures.map((f) => `- ${f.replaceAll("\n", "\n  ")}`), ""]),
    "## Problems the agents reported",
    "",
    ...(problems.length > 0 ? problems.map((p) => `- ${p.replaceAll("\n", " ")}`) : ["None. (Agents report a missing file, an unexpected block or a tool failing silently here.)"]),
    "",
    "## Gates so far",
    "",
    "| Stage | Attempts | Status |",
    "| --- | --- | --- |",
    ...summarise(entries).map((r) => `| ${r.stage} | ${r.attempts} | ${r.status} |`),
    "",
    "## To carry on",
    "",
    "Fix the cause or decide what the run should do, then relaunch the same run in the same session with a note, for example:",
    "",
    `> Relaunch the lights-out run for ${ticket} with note "<what you changed or decided>"`,
    "",
    "Stages that passed return their saved results; this stage gets two more tries and sees your note.",
    "",
  ];
  return lines.join("\n");
}

// ---------- main ----------

/** When this run started: prepare stamps it, every later gate reports minutes since. */
function elapsedMinutes(root: string, ticket: string, now: number, start: boolean): number | undefined {
  const path = join(root, "var", "lights-out", ticket, "run.json");
  if (start) {
    mkdirSync(join(root, "var", "lights-out", ticket), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ startedAt: new Date(now).toISOString() })}\n`);
    return 0;
  }
  try {
    const startedAt = Date.parse((JSON.parse(readFileSync(path, "utf8")) as { startedAt: string }).startedAt);
    return Number.isNaN(startedAt) ? undefined : Math.round((now - startedAt) / 60000);
  } catch {
    return undefined;
  }
}

export function runGate(o: Options, cwd: string, run: Runner = realRunner, now: number = Date.now()): Result {
  const root = (tryGit(cwd, ["rev-parse", "--show-toplevel"]) ?? cwd).trim();
  const branch = branchFor(o.ticket);
  const dir = ticketDir(root, o.base, o.ticket) ?? "";
  const c: Ctx = { cwd: root, o, dir, branch, run, failures: [], facts: {} };
  let status: Result["status"];
  try {
    if (o.check !== "prepare" && o.check !== "stop" && !dir) throw new GateError(`No reviewed intent for ${o.ticket} on ${o.base}.`);
    ({ prepare, spec, implement, assess, prove, stop: () => undefined })[o.check](c);
    status = c.failures.length === 0 ? "pass" : "fail";
  } catch (error) {
    status = error instanceof GateError ? "fail" : "error";
    c.failures.push((error as Error).message);
  }
  const outDir = join(root, "var", "lights-out", o.ticket);
  mkdirSync(outDir, { recursive: true });
  c.facts.elapsedMinutes = elapsedMinutes(root, o.ticket, now, o.check === "prepare");
  if (o.check === "stop") {
    const report = join("var", "lights-out", o.ticket, "needs-human.md");
    writeFileSync(join(root, report), stopReport(readLog(root, o.ticket), o.ticket, o.stage!, branch, o.problems));
    c.facts.report = report;
    return { check: o.check, ticket: o.ticket, attempt: o.attempt, precheck: false, status: "pass", failures: [], facts: c.facts };
  }
  const entry: LogEntry = { check: o.check, attempt: o.attempt, precheck: o.precheck, status, failures: c.failures };
  appendFileSync(logPath(root, o.ticket), `${JSON.stringify(entry)}\n`);
  writeFileSync(join(outDir, "gates.json"), `${JSON.stringify({ stages: summarise(readLog(root, o.ticket)) }, null, 2)}\n`);
  return { check: o.check, ticket: o.ticket, attempt: o.attempt, precheck: o.precheck, status, failures: c.failures, facts: c.facts };
}

export function exitCode(r: Result): number {
  return r.status === "pass" ? 0 : r.status === "fail" ? 1 : 2;
}

function main(): number {
  let o: Options;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ check: process.argv[2], status: "error", failures: [(error as Error).message], facts: {} })}\n`);
    return 2;
  }
  const r = runGate(o, process.cwd());
  // Failures can hold test output; keep the line short enough for the agent to hand back whole.
  const short = { ...r, failures: r.failures.map((f) => (f.length > 1500 ? `${f.slice(0, 700)}\n...\n${f.slice(-700)}` : f)) };
  process.stdout.write(`${JSON.stringify(short)}\n`);
  return exitCode(r);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main();
