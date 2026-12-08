/**
 * Branch risk rating: the deterministic part. Pure functions, no git, no I/O,
 * so the same changes and the same rules always give the same tier.
 * See docs/risk-assessment.md for the rules file and the output shape.
 */

export const TIERS = ["Low", "Medium", "High"] as const;
export type Tier = (typeof TIERS)[number];

export function tierRank(tier: Tier): number {
  return TIERS.indexOf(tier);
}

export function maxTier(...tiers: Tier[]): Tier {
  return tiers.reduce<Tier>((a, b) => (tierRank(b) > tierRank(a) ? b : a), "Low");
}

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as readonly string[]).includes(value);
}

export interface Rule {
  id: string;
  tier: Tier;
  reason: string;
  /** Globs (`*` within a folder, `**` across folders), matched against the old and new path. */
  paths: string[];
  /** Only fire for files with this change. Default: any change. */
  when?: "changed" | "added" | "deleted";
  /**
   * Only fire if a changed line matches this regular expression (with optional flags, such as "i").
   * side "net-removed" fires only when more removed lines match than added lines.
   */
  lines?: { pattern: string; flags?: string; side?: "added" | "removed" | "either" | "net-removed" };
  /** Only fire if this top-level key of a JSON file differs between the two sides. */
  jsonKey?: string;
}

export interface RiskRules {
  version: 1;
  rules: Rule[];
  judgmentGuidance: string[];
}

/** git's --name-status letters we care about; a type change counts as modified. */
export type ChangeStatus = "A" | "M" | "D" | "R";

export interface FileChange {
  path: string;
  /** Set for renames: the path on the merge base. */
  oldPath?: string;
  status: ChangeStatus;
  addedLines: string[];
  removedLines: string[];
  /** File contents on each side, only needed for jsonKey rules. Undefined when the file doesn't exist on that side. */
  before?: string;
  after?: string;
}

export interface Reason {
  source: "rule" | "model";
  /** Rule id, or "model" for a judgment. */
  rule: string;
  tier: Tier;
  reason: string;
  files: string[];
}

export interface FileRating {
  path: string;
  oldPath?: string;
  status: ChangeStatus;
  tier: Tier;
  /** Ids of the rules that fired on this file (empty: undecided). */
  rules: string[];
}

export interface RuleRating {
  ruleTier: Tier;
  reasons: Reason[];
  files: FileRating[];
  undecided: string[];
}

export class RulesError extends Error {}

/** Checks the shape of a rules file; throws RulesError with the first problem. */
export function parseRules(text: string): RiskRules {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new RulesError(`risk rules are not valid JSON: ${(error as Error).message}`);
  }
  const d = data as Partial<RiskRules>;
  if (!d || typeof d !== "object") throw new RulesError("risk rules must be a JSON object");
  if (d.version !== 1) throw new RulesError(`unsupported risk rules version: ${String(d.version)}`);
  if (!Array.isArray(d.rules) || d.rules.length === 0) throw new RulesError("risk rules have no rules");
  const ids = new Set<string>();
  for (const [i, rule] of d.rules.entries()) {
    const where = `rule ${i + 1}${rule && typeof rule.id === "string" ? ` (${rule.id})` : ""}`;
    if (!rule || typeof rule.id !== "string" || !rule.id) throw new RulesError(`${where}: missing id`);
    if (ids.has(rule.id)) throw new RulesError(`${where}: duplicate id`);
    ids.add(rule.id);
    if (!isTier(rule.tier)) throw new RulesError(`${where}: tier must be Low, Medium or High`);
    if (typeof rule.reason !== "string" || !rule.reason) throw new RulesError(`${where}: missing reason`);
    if (!Array.isArray(rule.paths) || rule.paths.length === 0 || !rule.paths.every((p) => typeof p === "string")) {
      throw new RulesError(`${where}: paths must be a non-empty list of globs`);
    }
    if (rule.when !== undefined && !["changed", "added", "deleted"].includes(rule.when)) {
      throw new RulesError(`${where}: when must be changed, added or deleted`);
    }
    if (rule.lines !== undefined) {
      if (rule.lines.flags !== undefined && (typeof rule.lines.flags !== "string" || !/^[imsu]*$/.test(rule.lines.flags))) {
        throw new RulesError(`${where}: lines.flags may only use i, m, s and u`);
      }
      try {
        new RegExp(rule.lines.pattern, rule.lines.flags);
      } catch {
        throw new RulesError(`${where}: lines.pattern is not a valid regular expression`);
      }
      if (rule.lines.side !== undefined && !["added", "removed", "either", "net-removed"].includes(rule.lines.side)) {
        throw new RulesError(`${where}: lines.side must be added, removed, either or net-removed`);
      }
    }
    if (rule.jsonKey !== undefined && typeof rule.jsonKey !== "string") {
      throw new RulesError(`${where}: jsonKey must be a string`);
    }
  }
  const guidance = d.judgmentGuidance ?? [];
  if (!Array.isArray(guidance) || !guidance.every((g) => typeof g === "string")) {
    throw new RulesError("judgmentGuidance must be a list of strings");
  }
  return { version: 1, rules: d.rules, judgmentGuidance: guidance };
}

/** `*` matches within one folder, `**` matches any number of folders (including none), `?` one character. */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (c === "?") {
      out += "[^/]";
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

export function matchesAny(path: string, globs: string[]): boolean {
  return globs.some((g) => globToRegExp(g).test(path));
}

function jsonKeyValue(text: string | undefined, key: string): string | undefined {
  if (text === undefined) return undefined;
  try {
    const value = (JSON.parse(text) as Record<string, unknown>)[key];
    return value === undefined ? undefined : JSON.stringify(value);
  } catch {
    // An unparseable file can't prove the key is unchanged.
    return `unparseable:${text}`;
  }
}

export function ruleFires(rule: Rule, change: FileChange): boolean {
  const matchesNew = matchesAny(change.path, rule.paths);
  const matchesOld = change.oldPath !== undefined && matchesAny(change.oldPath, rule.paths);
  if (!matchesNew && !matchesOld) return false;
  // A rename out of a rule's paths removes the file from them, so it counts as a deletion there;
  // a rename into them counts as an addition.
  const movedOut = change.status === "R" && matchesOld && !matchesNew;
  const movedIn = change.status === "R" && matchesNew && !matchesOld;
  const when = rule.when ?? "changed";
  if (when === "added" && change.status !== "A" && !movedIn) return false;
  if (when === "deleted" && change.status !== "D" && !movedOut) return false;
  if (rule.lines) {
    const pattern = new RegExp(rule.lines.pattern, rule.lines.flags);
    const side = rule.lines.side ?? "either";
    const added = change.addedLines.filter((l) => pattern.test(l)).length;
    const removed = change.removedLines.filter((l) => pattern.test(l)).length;
    const hit =
      side === "added" ? added > 0 : side === "removed" ? removed > 0 : side === "net-removed" ? removed > added : added + removed > 0;
    if (!hit) return false;
  }
  if (rule.jsonKey !== undefined) {
    // Compare what the rule's paths hold on each side: a file moved out of them is gone, one moved in is new.
    const before = movedIn ? undefined : change.before;
    const after = movedOut ? undefined : change.after;
    if (jsonKeyValue(before, rule.jsonKey) === jsonKeyValue(after, rule.jsonKey)) return false;
  }
  return true;
}

/** Applies every rule to every changed file. The tier is the highest tier any rule set. */
export function rateChanges(rules: RiskRules, changes: FileChange[]): RuleRating {
  const files: FileRating[] = [];
  const byRule = new Map<string, Reason>();
  for (const change of [...changes].sort((a, b) => byCodePoint(a.path, b.path))) {
    const fired = rules.rules.filter((r) => ruleFires(r, change));
    for (const rule of fired) {
      const reason = byRule.get(rule.id) ?? { source: "rule", rule: rule.id, tier: rule.tier, reason: rule.reason, files: [] };
      reason.files.push(change.path);
      byRule.set(rule.id, reason);
    }
    files.push({
      path: change.path,
      ...(change.oldPath ? { oldPath: change.oldPath } : {}),
      status: change.status,
      tier: maxTier(...fired.map((r) => r.tier)),
      rules: fired.map((r) => r.id),
    });
  }
  const reasons = sortReasons([...byRule.values()]);
  return {
    ruleTier: maxTier(...reasons.map((r) => r.tier)),
    reasons,
    files,
    undecided: files.filter((f) => f.rules.length === 0).map((f) => f.path),
  };
}

/** Highest tier first, then rule id, so output order is stable. */
export function sortReasons(reasons: Reason[]): Reason[] {
  return [...reasons].sort((a, b) => tierRank(b.tier) - tierRank(a.tier) || byCodePoint(a.rule, b.rule));
}

/** Plain code-point order, so output is the same on every machine and locale. */
export function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface Judgment {
  reasons: { tier: Tier; files: string[]; reason: string }[];
}

export class JudgmentError extends Error {}

/**
 * Checks a model's judgment against the rated files: every reason names changed
 * files and a tier, and every undecided file is covered by some reason.
 */
export function parseJudgment(text: string, rating: RuleRating): Judgment {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new JudgmentError(`judgment is not valid JSON: ${(error as Error).message}`);
  }
  const reasons = (data as Partial<Judgment> | null)?.reasons;
  if (!Array.isArray(reasons)) throw new JudgmentError("judgment must have a reasons list");
  const changed = new Set(rating.files.map((f) => f.path));
  const covered = new Set<string>();
  for (const [i, r] of reasons.entries()) {
    const where = `judgment reason ${i + 1}`;
    if (!r || !isTier(r.tier)) throw new JudgmentError(`${where}: tier must be Low, Medium or High`);
    if (typeof r.reason !== "string" || !r.reason.trim()) throw new JudgmentError(`${where}: missing reason`);
    if (!Array.isArray(r.files) || r.files.length === 0) throw new JudgmentError(`${where}: must name the files that caused it`);
    for (const f of r.files) {
      if (typeof f !== "string" || !changed.has(f)) {
        throw new JudgmentError(`${where}: ${String(f)} is not a file changed on this branch`);
      }
      covered.add(f);
    }
  }
  const missing = rating.undecided.filter((f) => !covered.has(f));
  if (missing.length > 0) throw new JudgmentError(`judgment does not cover undecided files: ${missing.join(", ")}`);
  return { reasons };
}

export interface FinalRating {
  tier: Tier;
  reasons: Reason[];
  files: FileRating[];
}

/**
 * Adds a model's judgment to the rule rating. Each file's tier becomes the higher
 * of its rule tier and the judgment's, so a judgment can raise a tier but never lower one.
 */
export function applyJudgment(rating: RuleRating, judgment: Judgment | undefined): FinalRating {
  if (!judgment) return { tier: rating.ruleTier, reasons: rating.reasons, files: rating.files };
  const files = rating.files.map((f) => {
    const raised = judgment.reasons.filter((r) => r.files.includes(f.path)).map((r) => r.tier);
    return { ...f, tier: maxTier(f.tier, ...raised) };
  });
  const modelReasons: Reason[] = judgment.reasons.map((r) => ({
    source: "model",
    rule: "model",
    tier: r.tier,
    reason: r.reason,
    files: [...r.files].sort(byCodePoint),
  }));
  const reasons = sortReasons([...rating.reasons, ...modelReasons]);
  return { tier: maxTier(rating.ruleTier, ...files.map((f) => f.tier)), reasons, files };
}
