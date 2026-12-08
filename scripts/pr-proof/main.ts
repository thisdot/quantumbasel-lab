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
 * Reads only; the revert check runs in a throwaway git worktree.
 *
 * Exit codes: 0 written; 1 written, but --require-proof was given and a
 * criterion is not proven (or the spec has none); 2 could not run.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseCriteria } from "./criteria.js";
import { branchFacts, isTestFile, revertCheck } from "./git.js";
import { readCi, readGateHistory, readProofMap, readRisk, summariseRecord } from "./inputs.js";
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
  --exploration <path>     An exploration record file or folder to cite (repeatable)
  --out <file>             Where to write the Markdown (default var/pr-proof/<ticket>/pr.md)
  --require-proof          Exit 1 if any criterion is not proven by a test or record
`;

interface Options {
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
}

function parseArgs(argv: string[]): Options {
  const o: Options = { base: "main", scenarios: [], explorations: [], requireProof: false };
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
      case "--help": process.stdout.write(USAGE); process.exit(0);
      default: throw new Error(`Unknown option ${arg}`);
    }
  }
  if (!o.ticket && !o.spec) throw new Error("--ticket or --spec is required");
  return o;
}

function findSpec(ticket: string): string {
  for (const name of [ticket, ticket.toLowerCase(), ticket.toUpperCase()]) {
    const path = join("intent", name, "spec.md");
    if (existsSync(path)) return path;
  }
  return join("intent", ticket, "spec.md");
}

function main(): number {
  let o: Options;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const cwd = process.cwd();
  const specPath = o.spec ?? findSpec(o.ticket!);
  if (!existsSync(specPath)) {
    process.stderr.write(`Spec not found: ${specPath}\n`);
    return 2;
  }
  const ticket = o.ticket ?? dirname(specPath).split("/").pop() ?? "branch";
  const outPath = o.out ?? join("var", "pr-proof", ticket, "pr.md");
  const mapPath = o.map ?? (existsSync(join("var", "pr-proof", ticket, "proof-map.json")) ? join("var", "pr-proof", ticket, "proof-map.json") : undefined);

  const criteria = parseCriteria(readFileSync(specPath, "utf8"));
  const facts = branchFacts(cwd, o.base);
  process.stderr.write(`pr-proof: ${criteria.length} criteria, ${facts.changed.length} changed files; running tests at head and with the change reverted...\n`);
  const check = revertCheck(cwd, facts, runVitest);
  const map = readProofMap(mapPath);

  const partial: Omit<Report, "lookHere"> = {
    ticket,
    specPath,
    criteria: proveCriteria(criteria, check, map, summariseRecord, new Set(facts.changed.filter((f) => isTestFile(f.path)).map((f) => f.path))),
    facts,
    check,
    risk: readRisk(o.risk ?? [join("var", "assess", facts.head, "risk.json"), join("var", "assess", ticket, "risk.json")].find((p) => existsSync(p))),
    gates: readGateHistory(o.gateHistory),
    ci: readCi(join("ci", "last-run.json")),
    scenarios: o.scenarios.map((s) => summariseRecord(join("var", s))),
    explorations: o.explorations.map(summariseRecord),
    openFinds: map.openFinds,
  };
  const report: Report = { ...partial, lookHere: lookHere(partial) };

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, renderMarkdown(report));
  writeFileSync(join(dirname(outPath), "evidence.json"), `${JSON.stringify(report, null, 2)}\n`);

  const proven = report.criteria.filter((c) => c.status === "proven" || c.status === "record-only").length;
  process.stdout.write(`Wrote ${outPath}: ${proven} of ${criteria.length} criteria proven or on record, ${report.lookHere.length} item(s) under "Look here".\n`);
  if (o.requireProof && (criteria.length === 0 || proven < criteria.length)) return 1;
  return 0;
}

process.exitCode = main();
