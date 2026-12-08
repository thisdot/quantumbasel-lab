/**
 * Rates a branch's risk (Low, Medium or High) by what it touches.
 *
 *   npm run --silent assess -- --branch my-branch
 *   npm run --silent assess -- --branch my-branch --judgment var/assess/my-branch/judgment.json --output var/assess/my-branch/risk.json
 *
 * Prints the assessment as JSON on stdout and a short summary on stderr.
 * Reads only: it changes nothing in the repo (--output writes where you point it).
 * Rules come from gates/risk-rules.json on the base branch. Exit codes and the
 * JSON shape are in docs/risk-assessment.md.
 */
import { runCli } from "./risk/cli.js";

const { exitCode, stdout, stderr } = runCli(process.argv.slice(2), process.cwd());
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = exitCode;
