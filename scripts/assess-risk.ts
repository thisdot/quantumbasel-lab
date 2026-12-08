/**
 * Rates a branch's risk (Low, Medium or High) by what it touches.
 *
 *   npm run --silent assess -- --branch my-branch
 *   npm run --silent assess -- --branch my-branch --judgment var/assess/judgment.json --output var/assess/risk.json
 *
 * Prints the assessment as JSON on stdout and a short summary on stderr.
 * Reads only: it changes nothing in the repo (--output writes where you point it).
 * Rules come from gates/risk-rules.json on the base branch. Exit codes and the
 * JSON shape are in docs/risk-assessment.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { assessBranch, EXIT, summarize } from "./risk/assess.js";
import { TIERS, type Tier } from "./risk/rate.js";

const USAGE = `Usage: npm run --silent assess -- [options]

  --branch <ref>        Branch to rate (default: HEAD)
  --base <ref>          Branch it will merge into; the rules are read from here (default: main)
  --judgment <file>     A model's judgment to add (JSON, see docs/risk-assessment.md)
  --output <file>       Also write the JSON to this file
  --fail-at <tier>      Exit 1 if the tier is this or higher (Low, Medium or High)
  --require-judgment    Exit 4 if files no rule decided have no judgment yet
  --help                Show this help

Exit codes: 0 rated, 1 at or above --fail-at, 2 could not rate, 3 bad arguments, 4 judgment missing.`;

function usageError(message: string): never {
  process.stderr.write(`${message}\n\n${USAGE}\n`);
  process.exit(EXIT.usage);
}

const valued = new Set(["--branch", "--base", "--judgment", "--output", "--fail-at"]);
const flags = new Set(["--require-judgment", "--help"]);
const args: Record<string, string | true> = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i]!;
  const eq = arg.indexOf("=");
  const name = eq > 0 ? arg.slice(0, eq) : arg;
  if (valued.has(name)) {
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
    if (value === undefined || value === "") usageError(`${name} needs a value`);
    args[name] = value;
  } else if (flags.has(name) && eq < 0) {
    args[name] = true;
  } else {
    usageError(`Unknown argument: ${arg}`);
  }
}

if (args["--help"]) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(EXIT.rated);
}

let failAt: Tier | undefined;
if (typeof args["--fail-at"] === "string") {
  failAt = TIERS.find((t) => t.toLowerCase() === (args["--fail-at"] as string).toLowerCase());
  if (!failAt) usageError(`--fail-at must be Low, Medium or High`);
}

let judgment: string | undefined;
if (typeof args["--judgment"] === "string") {
  try {
    judgment = readFileSync(args["--judgment"], "utf8");
  } catch {
    const error = `can't read judgment file ${args["--judgment"]}`;
    process.stdout.write(`${JSON.stringify({ schemaVersion: 1, status: "error", error }, null, 2)}\n`);
    process.stderr.write(`Could not rate: ${error}\n`);
    process.exit(EXIT.couldNotRate);
  }
}

const outcome = assessBranch({
  cwd: process.cwd(),
  branch: typeof args["--branch"] === "string" ? args["--branch"] : "HEAD",
  base: typeof args["--base"] === "string" ? args["--base"] : "main",
  judgment,
  failAt,
  requireJudgment: args["--require-judgment"] === true,
});

const json = `${JSON.stringify(outcome.result, null, 2)}\n`;
process.stdout.write(json);
if (typeof args["--output"] === "string") {
  mkdirSync(dirname(args["--output"]), { recursive: true });
  writeFileSync(args["--output"], json);
}
process.stderr.write(`${summarize(outcome)}\n`);
process.exit(outcome.exitCode);
