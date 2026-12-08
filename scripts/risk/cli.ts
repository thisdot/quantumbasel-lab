/**
 * Command-line handling for scripts/assess-risk.ts, kept apart so tests can
 * run it without spawning a process.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { assessBranch, EXIT, SCHEMA_VERSION, summarize } from "./assess.js";
import { TIERS, type Tier } from "./rate.js";

export const USAGE = `Usage: npm run --silent assess -- [options]

  --branch <ref>        Branch to rate (default: HEAD)
  --base <ref>          Branch it will merge into; the rules are read from here (default: main)
  --judgment <file>     A model's judgment to add (JSON, see docs/risk-assessment.md)
  --output <file>       Also write the JSON to this file
  --fail-at <tier>      Exit 1 if the tier is this or higher (Low, Medium or High)
  --require-judgment    Exit 4 if files no rule decided have no judgment yet
  --help                Show this help

Exit codes: 0 rated, 1 at or above --fail-at, 2 could not rate, 3 bad arguments, 4 judgment missing.`;

export interface CliArgs {
  help: boolean;
  branch: string;
  base: string;
  judgmentFile?: string;
  outputFile?: string;
  failAt?: Tier;
  requireJudgment: boolean;
}

export type ParsedArgs = { ok: true; args: CliArgs } | { ok: false; error: string };

const VALUED = ["--branch", "--base", "--judgment", "--output", "--fail-at"] as const;
const FLAGS = ["--require-judgment", "--help"] as const;

/** Long flag names only, as `--name value` or `--name=value`. */
export function parseArgs(argv: string[]): ParsedArgs {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    if ((VALUED as readonly string[]).includes(name)) {
      const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "" || (eq < 0 && value.startsWith("--"))) return { ok: false, error: `${name} needs a value` };
      values[name] = value;
    } else if ((FLAGS as readonly string[]).includes(name) && eq < 0) {
      flags.add(name);
    } else {
      return { ok: false, error: `Unknown argument: ${arg}` };
    }
  }
  let failAt: Tier | undefined;
  if (values["--fail-at"] !== undefined) {
    failAt = TIERS.find((t) => t.toLowerCase() === values["--fail-at"]!.toLowerCase());
    if (!failAt) return { ok: false, error: "--fail-at must be Low, Medium or High" };
  }
  return {
    ok: true,
    args: {
      help: flags.has("--help"),
      branch: values["--branch"] ?? "HEAD",
      base: values["--base"] ?? "main",
      judgmentFile: values["--judgment"],
      outputFile: values["--output"],
      failAt,
      requireJudgment: flags.has("--require-judgment"),
    },
  };
}

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs the command in `cwd`. Writes nothing except the --output file.
 * Any unexpected failure (git missing, --output not writable) is exit 2, never 1,
 * so a gate can't read a crash as a rating.
 */
export function runCli(argv: string[], cwd: string): CliResult {
  try {
    return run(argv, cwd);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const result = { schemaVersion: SCHEMA_VERSION, status: "error", error: `unexpected failure: ${message}` };
    return { exitCode: EXIT.couldNotRate, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: `Could not rate: ${message}\n` };
  }
}

function run(argv: string[], cwd: string): CliResult {
  const parsed = parseArgs(argv);
  if (!parsed.ok) return { exitCode: EXIT.usage, stdout: "", stderr: `${parsed.error}\n\n${USAGE}\n` };
  const { args } = parsed;
  if (args.help) return { exitCode: EXIT.rated, stdout: `${USAGE}\n`, stderr: "" };

  let judgment: string | undefined;
  if (args.judgmentFile !== undefined) {
    try {
      judgment = readFileSync(resolve(cwd, args.judgmentFile), "utf8");
    } catch {
      const error = `can't read judgment file ${args.judgmentFile}`;
      const result = { schemaVersion: SCHEMA_VERSION, status: "error", error, branch: { ref: args.branch }, base: { ref: args.base } };
      const json = `${JSON.stringify(result, null, 2)}\n`;
      writeOutput(cwd, args.outputFile, json);
      return { exitCode: EXIT.couldNotRate, stdout: json, stderr: `Could not rate ${args.branch}: ${error}\n` };
    }
  }

  const outcome = assessBranch({
    cwd,
    branch: args.branch,
    base: args.base,
    judgment,
    failAt: args.failAt,
    requireJudgment: args.requireJudgment,
  });
  const json = `${JSON.stringify(outcome.result, null, 2)}\n`;
  writeOutput(cwd, args.outputFile, json);
  return { exitCode: outcome.exitCode, stdout: json, stderr: `${summarize(outcome)}\n` };
}

/** Writes the JSON to --output, if given, even when rating failed, so a workflow can read the error. */
function writeOutput(cwd: string, outputFile: string | undefined, json: string): void {
  if (outputFile === undefined) return;
  const path = resolve(cwd, outputFile);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, json);
}
