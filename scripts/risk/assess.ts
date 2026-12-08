/**
 * Rates a branch against its base: reads the rules from the base, applies them
 * to the branch's changes, and adds a model's judgment if one is given.
 * Output shape and exit codes: docs/risk-assessment.md.
 */
import { GitError, listChanges, mergeBase, readAtCommit, resolveCommit, topLevel } from "./git.js";
import {
  applyJudgment,
  JudgmentError,
  parseJudgment,
  parseRules,
  rateChanges,
  RulesError,
  tierRank,
  type FileRating,
  type Reason,
  type Tier,
} from "./rate.js";

export const RULES_PATH = "gates/risk-rules.json";
export const SCHEMA_VERSION = 1;

export const EXIT = {
  /** Rated, and below --fail-at if one was given. */
  rated: 0,
  /** Rated at or above --fail-at. */
  atOrAboveFailAt: 1,
  /** Could not rate: unknown ref, missing or invalid rules on the base, invalid judgment. */
  couldNotRate: 2,
  /** Bad command-line arguments. */
  usage: 3,
  /** Rated by the rules, but undecided files still need a judgment and --require-judgment was given. */
  judgmentMissing: 4,
} as const;

export interface AssessOptions {
  cwd: string;
  branch: string;
  base: string;
  /** Contents of a judgment file, if any. */
  judgment?: string;
  failAt?: Tier;
  requireJudgment?: boolean;
}

export interface RiskAssessment {
  schemaVersion: typeof SCHEMA_VERSION;
  status: "rated";
  tier: Tier;
  ruleTier: Tier;
  judgment: "not-needed" | "pending" | "applied";
  branch: { ref: string; commit: string };
  base: { ref: string; commit: string };
  mergeBase: string;
  criteria: { path: string; commit: string };
  reasons: Reason[];
  files: FileRating[];
  undecided: string[];
  judgmentGuidance: string[];
}

export interface RiskAssessmentError {
  schemaVersion: typeof SCHEMA_VERSION;
  status: "error";
  error: string;
  branch: { ref: string };
  base: { ref: string };
}

export interface AssessOutcome {
  result: RiskAssessment | RiskAssessmentError;
  exitCode: number;
}

export function assessBranch(options: AssessOptions): AssessOutcome {
  const { branch, base } = options;
  const fail = (error: string): AssessOutcome => ({
    result: { schemaVersion: SCHEMA_VERSION, status: "error", error, branch: { ref: branch }, base: { ref: base } },
    exitCode: EXIT.couldNotRate,
  });
  try {
    let cwd: string;
    try {
      cwd = topLevel(options.cwd);
    } catch {
      return fail(`${options.cwd} is not inside a git repository`);
    }
    let baseCommit: string;
    let headCommit: string;
    try {
      baseCommit = resolveCommit(cwd, base);
    } catch {
      return fail(`base ${base} is not a commit in this repository`);
    }
    try {
      headCommit = resolveCommit(cwd, branch);
    } catch {
      return fail(`branch ${branch} is not a commit in this repository`);
    }

    // The rules come from the base, never from the branch being rated.
    const rulesText = readAtCommit(cwd, baseCommit, RULES_PATH);
    if (rulesText === undefined) return fail(`${RULES_PATH} is missing on ${base}, so the branch can't be rated`);
    const rules = parseRules(rulesText);

    const from = mergeBase(cwd, baseCommit, headCommit);
    const rating = rateChanges(rules, listChanges(cwd, from, headCommit));
    const judgment = options.judgment === undefined ? undefined : parseJudgment(options.judgment, rating);
    const final = applyJudgment(rating, judgment);

    const result: RiskAssessment = {
      schemaVersion: SCHEMA_VERSION,
      status: "rated",
      tier: final.tier,
      ruleTier: rating.ruleTier,
      judgment: judgment ? "applied" : rating.undecided.length > 0 ? "pending" : "not-needed",
      branch: { ref: branch, commit: headCommit },
      base: { ref: base, commit: baseCommit },
      mergeBase: from,
      criteria: { path: RULES_PATH, commit: baseCommit },
      reasons: final.reasons,
      files: final.files,
      undecided: rating.undecided,
      judgmentGuidance: rules.judgmentGuidance,
    };

    let exitCode: number = EXIT.rated;
    if (options.failAt && tierRank(result.tier) >= tierRank(options.failAt)) exitCode = EXIT.atOrAboveFailAt;
    else if (options.requireJudgment && result.judgment === "pending") exitCode = EXIT.judgmentMissing;
    return { result, exitCode };
  } catch (error) {
    if (error instanceof RulesError) return fail(`${RULES_PATH} on ${base}: ${error.message}`);
    if (error instanceof JudgmentError || error instanceof GitError) return fail(error.message);
    throw error;
  }
}

/** One line per reason, for people reading the terminal. */
export function summarize(outcome: AssessOutcome): string {
  const r = outcome.result;
  if (r.status === "error") return `Could not rate ${r.branch.ref}: ${r.error}`;
  const lines = [`Risk: ${r.tier} (${r.branch.ref} against ${r.base.ref}, rules from ${r.base.ref}:${r.criteria.path})`];
  for (const reason of r.reasons) {
    lines.push(`  ${reason.tier.padEnd(6)} ${reason.source === "rule" ? reason.rule : "judgment"}: ${reason.reason} [${reason.files.join(", ")}]`);
  }
  if (r.judgment === "pending") lines.push(`  Needs judgment: no rule decided ${r.undecided.join(", ")}`);
  if (r.reasons.length === 0 && r.files.length === 0) lines.push("  No changes.");
  return lines.join("\n");
}
