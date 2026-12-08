/**
 * PR proof writer: from a ticket's spec and a finished branch, write the PR
 * description in Markdown, with the proof for each acceptance criterion.
 *
 *   npm run pr-proof -- --ticket ENG-118
 *   npm run pr-proof -- --ticket ENG-118 --risk var/assess/ENG-118/risk.json \
 *       --gate-history var/workflow/ENG-118/gates.json --scenario black-friday \
 *       --exploration var/explore/ENG-118 --map var/pr-proof/ENG-118/proof-map.json
 *
 * Writes var/pr-proof/<ticket>/pr.md and evidence.json (or --out <file>).
 * Reads only; the CI checks and the revert check run in a throwaway copy of
 * the branch head, so there is no need to run `npm run ci` first.
 *
 * Exit codes: 0 written; 1 written, but --require-proof was given and a
 * criterion is not proven (or the spec has none); 2 could not run.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseCriteria } from "./criteria.js";
import { ciAtHead, runCiChecks, type CheckRunner } from "./checks.js";
import { branchFacts, isTestFile, revertCheck, type TestRunner } from "./git.js";
import { readGateHistory, readProofMap, readRisk, summariseRecordIn } from "./inputs.js";
import { lookHere, proveCriteria, renderMarkdown, type Report } from "./report.js";
import { runVitest } from "./tests.js";

const USAGE = `Usage: npm run pr-proof -- --ticket <ticket> [options]

  --ticket <id>            Ticket folder under intent/ (for example ENG-118)
  --spec <file>            Spec to read (default intent/<ticket>/spec.md)
  --base <branch>          Branch to compare with (default main)
  --risk <file>            Risk assessment JSON from \`npm run assess\` (default
                           var/assess/<branch>/risk.json or var/assess/<ticket>/risk.json)
  --gate-history <file>    The workflow's gate history JSON
  --map <file>             Proof map: which tests and records prove which criterion
                           (default var/pr-proof/<ticket>/proof-map.json if it exists)
  --scenario <name>        A scenario whose var/<name>/ records to cite (repeatable)
  --exploration <path>     An exploration record file or folder to cite (repeatable;
                           default intent/<ticket>/exploration.md if it exists)
  --out <file>             Where to write the Markdown (default var/pr-proof/<ticket>/pr.md)
  --require-proof          Exit 1 if any criterion is not proven by a test or record
`;

export interface Options {
  ticket?: string;
  spec?: string;
  base: string;
  risk?: string;
  gateHistory?: string;
  map?: string;
  scenarios: string[];
  explorations: string[];
  out?: string;
  requireProof: boolean;
  help: boolean;
}

export function parseArgs(argv: string[]): Options {
  const o: Options = { base: "main", scenarios: [], explorations: [], requireProof: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    const value = () => {
      const v = inline ?? argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
      return v;
    };
    switch (flag) {
      case "--ticket": o.ticket = value(); break;
      case "--spec": o.spec = value(); break;
      case "--base": o.base = value(); break;
      case "--risk": o.risk = value(); break;
      case "--gate-history": o.gateHistory = value(); break;
      case "--map": o.map = value(); break;
      case "--scenario": o.scenarios.push(value()); break;
      case "--exploration": o.explorations.push(value()); break;
      case "--out": o.out = value(); break;
      case "--require-proof": o.requireProof = true; break;
      case "--help": o.help = true; break;
      default: throw new Error(`Unknown option ${arg}`);
    }
  }
  if (!o.help && !o.ticket && !o.spec) throw new Error("--ticket or --spec is required");
  return o;
}

export function findSpec(cwd: string, ticket: string): string {
  // Match the folder's name as it is on disk, so a case-insensitive file
  // system (macOS) gives the same answer as a case-sensitive one.
  const folders = existsSync(join(cwd, "intent")) ? readdirSync(join(cwd, "intent")) : [];
  const name = [ticket, ...folders.filter((f) => f.toLowerCase() === ticket.toLowerCase())].find((f) => folders.includes(f) && existsSync(join(cwd, "intent", f, "spec.md")));
  return join("intent", name ?? ticket, "spec.md");
}

export interface Result {
  exitCode: number;
  /** What to print on stdout and stderr. */
  stdout: string;
  stderr: string;
  outPath?: string;
  report?: Report;
}

/** Everything the command does, with the working folder and the test runner passed in so tests can drive it. */
export function writeProof(o: Options, cwd: string, runTests: TestRunner = runVitest, runChecks: CheckRunner = runCiChecks): Result {
  if (o.help) return { exitCode: 0, stdout: USAGE, stderr: "" };
  const at = (path: string) => (isAbsolute(path) ? path : join(cwd, path));
  const specPath = o.spec ?? findSpec(cwd, o.ticket!);
  if (!existsSync(at(specPath))) return { exitCode: 2, stdout: "", stderr: `Spec not found: ${specPath}\n` };
  const ticket = o.ticket ?? dirname(specPath).split("/").pop() ?? "branch";
  const outPath = o.out ?? join("var", "pr-proof", ticket, "pr.md");
  const defaultMap = join("var", "pr-proof", ticket, "proof-map.json");
  const mapPath = o.map ?? (existsSync(at(defaultMap)) ? defaultMap : undefined);

  // A failed run must not leave an older PR body looking current.
  rmSync(at(outPath), { force: true });
  rmSync(join(dirname(at(outPath)), "evidence.json"), { force: true });

  const criteria = parseCriteria(readFileSync(at(specPath), "utf8"));
  let facts;
  try {
    facts = branchFacts(cwd, o.base);
  } catch (error) {
    return { exitCode: 2, stdout: "", stderr: `${(error as Error).message}\n` };
  }
  const stderr = `pr-proof: ${criteria.length} criteria, ${facts.changed.length} changed files; running the CI checks and tests at head, then the tests with the change reverted...\n`;
  const check = revertCheck(cwd, facts, runTests, runChecks);
  const map = readProofMap(mapPath && at(mapPath));
  const riskPath = o.risk ?? [join("var", "assess", facts.head, "risk.json"), join("var", "assess", ticket, "risk.json")].find((p) => existsSync(at(p)));

  const partial: Omit<Report, "lookHere"> = {
    ticket,
    specPath,
    criteria: proveCriteria(criteria, check, map, (p) => summariseRecordIn(cwd, p), new Set(facts.changed.filter((f) => isTestFile(f.path)).map((f) => f.path))),
    facts,
    check,
    risk: withSource(readRisk(riskPath && at(riskPath)), riskPath),
    gates: readGateHistory(o.gateHistory && at(o.gateHistory)),
    ci: ciAtHead(check.checks, check.atHead, facts.headCommit),
    scenarios: o.scenarios.map((s) => summariseRecordIn(cwd, join("var", s))),
    // The explore stage copies its record next to the intent (`npm run explore -- report --output intent/<ticket>/exploration.md`).
    explorations: (o.explorations.length > 0 ? o.explorations : [join(dirname(specPath), "exploration.md")].filter((p) => existsSync(at(p)))).map((e) => summariseRecordIn(cwd, e)),
    openFinds: map.openFinds,
  };
  const report: Report = { ...partial, lookHere: lookHere(partial) };

  mkdirSync(dirname(at(outPath)), { recursive: true });
  writeFileSync(at(outPath), renderMarkdown(report));
  writeFileSync(join(dirname(at(outPath)), "evidence.json"), `${JSON.stringify(report, null, 2)}\n`);

  const proven = report.criteria.filter((c) => c.status === "proven").length;
  const weaker = report.criteria.filter((c) => c.status === "record-only" || c.status === "load-only").length;
  const stdout = `Wrote ${outPath}: ${proven} of ${criteria.length} criteria proven by a test${weaker ? `, ${weaker} by weaker evidence` : ""}, ${report.lookHere.length} item(s) under "Look here".\n`;
  const exitCode = o.requireProof && (criteria.length === 0 || proven + weaker < criteria.length) ? 1 : 0;
  return { exitCode, stdout, stderr, outPath, report };
}

/** Show the path as given, not the absolute one it was read from. */
function withSource<T extends { source?: string }>(value: T, path: string | undefined): T {
  return path && "source" in value ? { ...value, source: path } : value;
}

function main(): number {
  let result: Result;
  try {
    result = writeProof(parseArgs(process.argv.slice(2)), process.cwd());
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  process.stderr.write(result.stderr);
  process.stdout.write(result.stdout);
  return result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main();
