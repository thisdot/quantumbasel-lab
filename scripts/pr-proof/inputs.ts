/**
 * Optional inputs from other stages: the risk assessment, the workflow's
 * gate history, a CI result file, the proof map, and scenario or exploration
 * records. Each reader accepts a few likely shapes and says plainly when an
 * input is missing or unreadable instead of guessing.
 */
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";

// ---------- risk ----------

export interface RiskReason {
  reason: string;
  files: string[];
  /** The tier this reason set, when the assessment says. */
  tier?: string;
  /** "rule" or "model", when the assessment says. */
  source?: string;
}

/**
 * The assess stage's output (`npm run assess`, schema version 1, see
 * docs/risk-assessment.md once it lands) is read field by field; other
 * shapes with a tier and reasons work too.
 */
export type Risk =
  | {
      state: "assessed";
      tier: string;
      reasons: RiskReason[];
      source: string;
      /** Tier from the rules alone. */
      ruleTier?: string;
      /** not-needed, pending (tier is a lower bound) or applied. */
      judgment?: string;
      /** Files no rule decided. */
      undecided?: string[];
      /** Commit the assessment rated. */
      commit?: string;
      /** The tier the assessment stated, when a rule tier in it was higher (the higher one is shown). */
      statedTier?: string;
    }
  | { state: "missing"; source?: string }
  | { state: "unreadable"; source: string; error: string };

const TIERS = ["low", "medium", "high"];

export function readRisk(path: string | undefined): Risk {
  if (!path) return { state: "missing" };
  if (!existsSync(path)) return { state: "missing", source: path };
  try {
    return normaliseRisk(JSON.parse(readFileSync(path, "utf8")), path);
  } catch (error) {
    return { state: "unreadable", source: path, error: (error as Error).message };
  }
}

export function normaliseRisk(data: unknown, source: string): Risk {
  const root = asRecord(data);
  if (root?.schemaVersion !== undefined && root.schemaVersion !== 1) {
    return { state: "unreadable", source, error: `unknown assessment schema version ${JSON.stringify(root.schemaVersion)} (this reads version 1)` };
  }
  if (root?.status === "error") return { state: "unreadable", source, error: `the assessment could not rate the branch: ${String(root.error ?? "no reason given")}` };
  const holder = asRecord(root?.risk) ?? asRecord(root?.assessment) ?? root;
  const rawTier = firstString(holder, ["tier", "risk", "level", "rating"]);
  if (!rawTier || !TIERS.includes(rawTier.toLowerCase())) {
    return { state: "unreadable", source, error: `no tier of Low, Medium or High (found ${JSON.stringify(rawTier ?? null)})` };
  }
  const tier = capitalise(rawTier);
  const rawReasons = holder?.reasons ?? holder?.findings ?? holder?.rules ?? [];
  const reasons: RiskReason[] = (Array.isArray(rawReasons) ? rawReasons : []).map((r: unknown) => {
    if (typeof r === "string") return { reason: r, files: [] };
    const rec = asRecord(r) ?? {};
    const reason = firstString(rec, ["reason", "summary", "message", "text", "why", "rule", "description"]) ?? JSON.stringify(r);
    const files = rec.files ?? rec.paths ?? rec.file ?? rec.path ?? [];
    const reasonTier = firstString(rec, ["tier", "level"]);
    return {
      reason,
      files: (Array.isArray(files) ? files : [files]).filter((f): f is string => typeof f === "string"),
      tier: reasonTier ? capitalise(reasonTier) : undefined,
      source: firstString(rec, ["source"]),
    };
  });
  const ruleTier = firstString(holder, ["ruleTier"]);
  // Never show less than a rule set: the stated tier, the rules' tier, any
  // rule reason's tier and a tier at the top level all count; the highest wins.
  const candidates = [tier, ruleTier, firstString(root, ["tier", "risk", "level", "rating"]), ...reasons.filter((r) => r.source !== "model").map((r) => r.tier)]
    .filter((t): t is string => typeof t === "string" && TIERS.includes(t.toLowerCase()))
    .map(capitalise);
  const highest = candidates.reduce((a, b) => (TIERS.indexOf(b.toLowerCase()) > TIERS.indexOf(a.toLowerCase()) ? b : a), tier);
  const undecided = Array.isArray(holder?.undecided) ? holder.undecided.filter((f): f is string => typeof f === "string") : undefined;
  return {
    state: "assessed",
    tier: highest,
    statedTier: highest !== tier ? tier : undefined,
    reasons,
    source,
    ruleTier: ruleTier ? capitalise(ruleTier) : undefined,
    judgment: firstString(holder, ["judgment"]),
    undecided,
    commit: firstString(asRecord(holder?.branch), ["commit"]),
  };
}

function capitalise(tier: string): string {
  return tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase();
}

// ---------- gate history ----------

export interface GateRecord {
  stage: string;
  attempts: number;
  status: string;
  detail?: string;
}

export type GateHistory = { state: "read"; gates: GateRecord[]; source: string } | { state: "missing" } | { state: "unreadable"; source: string; error: string };

export function readGateHistory(path: string | undefined): GateHistory {
  if (!path) return { state: "missing" };
  try {
    return { state: "read", gates: normaliseGates(JSON.parse(readFileSync(path, "utf8"))), source: path };
  } catch (error) {
    return { state: "unreadable", source: path, error: (error as Error).message };
  }
}

export function normaliseGates(data: unknown): GateRecord[] {
  const root = asRecord(data);
  let entries: unknown[];
  if (Array.isArray(data)) entries = data;
  else if (Array.isArray(root?.stages)) entries = root.stages as unknown[];
  else if (Array.isArray(root?.gates)) entries = root.gates as unknown[];
  else if (root) entries = Object.entries(root).map(([stage, v]) => ({ stage, ...(asRecord(v) ?? { status: v }) }));
  else entries = [];
  return entries.map((e) => {
    const rec = asRecord(e) ?? {};
    const retries = typeof rec.retries === "number" ? rec.retries : undefined;
    const attemptsField = rec.attempts ?? rec.tries;
    const attempts =
      typeof attemptsField === "number" ? attemptsField : Array.isArray(attemptsField) ? attemptsField.length : retries !== undefined ? retries + 1 : 1;
    const status = firstString(rec, ["status", "result", "outcome", "verdict"]) ?? "unknown";
    const detailField = rec.reason ?? rec.detail ?? rec.failures ?? rec.message;
    const detail = detailField === undefined ? undefined : typeof detailField === "string" ? detailField : JSON.stringify(detailField);
    return { stage: firstString(rec, ["stage", "name", "gate"]) ?? "unnamed", attempts, status, detail };
  });
}

export function gatePassed(status: string): boolean {
  return ["pass", "passed", "ok", "success", "succeeded", "green"].includes(status.toLowerCase());
}

// ---------- CI ----------

export type CiResult =
  | { state: "read"; status: string; commit: string; startedAt?: string; steps: Array<{ step: string; status: string }> }
  | { state: "missing" }
  | { state: "unreadable"; error: string };

export function readCi(path: string): CiResult {
  if (!existsSync(path)) return { state: "missing" };
  try {
    const data = asRecord(JSON.parse(readFileSync(path, "utf8"))) ?? {};
    const steps = (Array.isArray(data.steps) ? data.steps : []).map((s: unknown) => {
      const rec = asRecord(s) ?? {};
      return { step: String(rec.step ?? "?"), status: String(rec.status ?? "?") };
    });
    return {
      state: "read",
      status: String(data.status ?? "unknown"),
      commit: String(data.commit ?? ""),
      startedAt: typeof data.startedAt === "string" ? data.startedAt : undefined,
      steps,
    };
  } catch (error) {
    return { state: "unreadable", error: (error as Error).message };
  }
}

// ---------- proof map ----------

/** What the agent claims proves each criterion. The script verifies every claim. */
export interface ProofMap {
  criteria: Record<string, { tests: string[]; records: string[]; note?: string }>;
  openFinds: Array<{ summary: string; record?: string }>;
}

export function readProofMap(path: string | undefined): ProofMap {
  const empty: ProofMap = { criteria: {}, openFinds: [] };
  if (!path || !existsSync(path)) return empty;
  return normaliseProofMap(JSON.parse(readFileSync(path, "utf8")));
}

export function normaliseProofMap(data: unknown): ProofMap {
  const root = asRecord(data) ?? {};
  const criteria: ProofMap["criteria"] = {};
  const add = (id: unknown, value: unknown) => {
    if (typeof id !== "string") return;
    const rec = asRecord(value) ?? {};
    const key = id.toUpperCase().replace(/^AC[-_ ]?0*/, "AC");
    criteria[key] = {
      tests: stringList(rec.tests ?? rec.test),
      records: stringList(rec.records ?? rec.record ?? rec.evidence),
      note: typeof rec.note === "string" ? rec.note : undefined,
    };
  };
  const list = Array.isArray(data) ? data : root.criteria;
  if (Array.isArray(list)) for (const item of list) add(asRecord(item)?.criterion ?? asRecord(item)?.id, item);
  else for (const [id, value] of Object.entries(asRecord(list) ?? {})) add(id, value);

  const finds = Array.isArray(root.openFinds) ? root.openFinds : [];
  const openFinds = finds.map((f: unknown) => {
    if (typeof f === "string") return { summary: f };
    const rec = asRecord(f) ?? {};
    return { summary: String(rec.summary ?? rec.find ?? JSON.stringify(f)), record: typeof rec.record === "string" ? rec.record : undefined };
  });
  return { criteria, openFinds };
}

// ---------- scenario and exploration records ----------

export interface RecordSummary {
  path: string;
  exists: boolean;
  /** Why the path was not read, when it was refused (for example outside the repo's var/ and intent/). */
  refused?: string;
  /** For a folder, the files in it with their line counts. */
  files: Array<{ name: string; lines: number; statusCounts: Record<string, number> }>;
}

export function summariseRecord(path: string): RecordSummary {
  if (!existsSync(path)) return { path, exists: false, files: [] };
  // lstat: a link inside a record folder is skipped, never followed or crashed on.
  const paths = statSync(path).isDirectory()
    ? readdirSync(path)
        .sort()
        .map((name) => ({ name, full: join(path, name) }))
        .filter((f) => lstatSync(f.full).isFile())
    : [{ name: basename(path), full: path }];
  const files = paths.map(({ name, full }) => {
    let text: string;
    try {
      text = readFileSync(full, "utf8");
    } catch {
      return { name, lines: 0, statusCounts: {} };
    }
    const lines = text.split("\n").filter((l) => l.trim() !== "");
    const statusCounts: Record<string, number> = {};
    if (name.endsWith(".jsonl")) {
      for (const line of lines) {
        const m = /"status"\s*:\s*(\d{3})\b/.exec(line);
        if (m && Number(m[1]) >= 400) statusCounts[m[1]!] = (statusCounts[m[1]!] ?? 0) + 1;
      }
    }
    return { name, lines: lines.length, statusCounts };
  });
  return { path, exists: true, files };
}

/**
 * Reads a record only from the repo's var/ (run output) or intent/ folders,
 * so a proof map can't cite a file outside the run as evidence.
 */
export function summariseRecordIn(root: string, path: string): RecordSummary {
  const full = resolve(root, path);
  const rel = relative(resolve(root), full);
  const inside = ["var", "intent"].some((dir) => rel === dir || rel.startsWith(`${dir}${sep}`));
  if (!inside) return { path, exists: false, files: [], refused: "outside the repo's var/ and intent/" };
  return { ...summariseRecord(full), path };
}

// ---------- helpers ----------

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function firstString(rec: Record<string, unknown> | undefined, keys: string[]): string | undefined {
  for (const key of keys) {
    const v = rec?.[key];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  }
  return undefined;
}

function stringList(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
