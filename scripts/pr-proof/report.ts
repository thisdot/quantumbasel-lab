/**
 * Decides what proves each criterion, finds what the reviewer should look
 * at, and writes the PR Markdown. Every decision here is made in code from
 * evidence that exists; the model's part (the proof map) is only a claim
 * that this file checks.
 */
import { idPattern, type Criterion } from "./criteria.js";
import type { BranchFacts, RevertCheck } from "./git.js";
import { outcome, type Outcome, type TestCase, type TestStatus } from "./tests.js";
import { gatePassed, type CiResult, type GateHistory, type ProofMap, type RecordSummary, type Risk } from "./inputs.js";

/** Paths whose change a reviewer must always see (the guardrails and the rules the branch is judged by). */
export const GUARDED_PATHS = [
  ".githooks/",
  ".github/",
  ".gitattributes",
  "ci/",
  "scripts/install-hooks.sh",
  ".claude/",
  ".claude-plugin/",
  "gates/",
  "CODEOWNERS",
  "CLAUDE.md",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "vitest.config.ts",
  "fakes/",
  "trainer/",
  "demo/",
];

export type ProofStatus = "proven" | "load-only" | "failing" | "passes-without-change" | "record-only" | "unproven";

export interface TestEvidence {
  test: TestCase;
  atHead: Outcome;
  reverted: Outcome;
  /** How the test was linked to the criterion. */
  via: "id in test name" | "proof map";
}

export interface CriterionProof {
  criterion: Criterion;
  status: ProofStatus;
  tests: TestEvidence[];
  records: RecordSummary[];
  /** Claims in the proof map that point at nothing. */
  missing: string[];
  note?: string;
}

export interface Report {
  ticket: string;
  specPath: string;
  criteria: CriterionProof[];
  facts: BranchFacts;
  check: RevertCheck;
  risk: Risk;
  gates: GateHistory;
  ci: CiResult;
  scenarios: RecordSummary[];
  explorations: RecordSummary[];
  openFinds: ProofMap["openFinds"];
  lookHere: string[];
}

export function proveCriteria(
  criteria: Criterion[],
  check: RevertCheck,
  map: ProofMap,
  summarise: (path: string) => RecordSummary,
  /** Only tests in these files are linked by the id in their name (other tickets' tests may use the same ids). */
  changedTestFiles?: Set<string>,
): CriterionProof[] {
  return criteria.map((criterion) => {
    const tests: TestEvidence[] = [];
    const missing: string[] = [];
    const seen = new Set<string>();
    const addTest = (test: TestCase, via: TestEvidence["via"]) => {
      const key = `${test.file}\u0000${test.name}`;
      if (seen.has(key)) return;
      seen.add(key);
      tests.push({ test, via, atHead: outcome(check.atHead, test), reverted: outcome(check.reverted, test) });
    };

    const pattern = idPattern(criterion.id);
    if (!criterion.idProblem) {
      for (const test of check.atHead.tests) if ((!changedTestFiles || changedTestFiles.has(test.file)) && pattern.test(test.name)) addTest(test, "id in test name");
    }

    const claim = map.criteria[criterion.id];
    for (const wanted of claim?.tests ?? []) {
      const found = findTest(check.atHead.tests, wanted);
      if (found) addTest(found, "proof map");
      else missing.push(`test "${wanted}"`);
    }
    const records = (claim?.records ?? []).map(summarise);
    for (const r of records) if (!r.exists) missing.push(`record ${r.path}`);

    return { criterion, status: statusOf(tests, records), tests, records, missing, note: claim?.note };
  });
}

function statusOf(tests: TestEvidence[], records: RecordSummary[]): ProofStatus {
  // Any linked test that doesn't pass at head outweighs one that does.
  if (tests.some((t) => t.atHead !== "passed")) return "failing";
  if (tests.some((t) => t.reverted === "failed")) return "proven";
  if (tests.some((t) => t.reverted === "failed to load")) return "load-only";
  if (tests.length > 0) return "passes-without-change";
  if (records.some((r) => r.exists)) return "record-only";
  return "unproven";
}

/** Finds a test by "file > describe > title", "describe > title", or a title that only one test has. */
export function findTest(tests: TestCase[], wanted: string): TestCase | undefined {
  const w = wanted.trim();
  const exact = tests.find((t) => t.name === w || `${t.file} > ${t.name}` === w || `${t.file}: ${t.name}` === w);
  if (exact) return exact;
  const byTitle = tests.filter((t) => t.name.split(" > ").pop() === w || t.name.endsWith(` > ${w}`));
  return byTitle.length === 1 ? byTitle[0] : undefined;
}

export function lookHere(r: Omit<Report, "lookHere">): string[] {
  const items: string[] = [];
  const { facts, check, risk, gates, ci } = r;

  if (facts.baseNote) items.push(facts.baseNote);
  if (r.criteria.length === 0) items.push(`No acceptance criteria found in \`${r.specPath}\`, so nothing below is proven against the spec.`);

  if (risk.state === "missing") items.push("Risk tier not assessed: no risk file was given or it does not exist.");
  else if (risk.state === "unreadable") items.push(`Risk file \`${risk.source}\` could not be read (${inline(risk.error)}); treat the branch as unrated.`);
  else {
    const high = risk.reasons.filter((x) => x.tier === undefined || x.tier === "High");
    if (risk.tier === "High") items.push(`Risk tier is **High**: ${high.map((x) => inline(x.reason)).join("; ") || "no reasons given"}.`);
    if (risk.statedTier) items.push(`The assessment states **${risk.statedTier}**, below a tier its rules set; **${risk.tier}** is shown.`);
    if (risk.judgment === "pending") {
      items.push(`Risk tier is a lower bound: no judgment yet for ${risk.undecided?.length ? risk.undecided.map(code).join(", ") : "the files no rule decided"}.`);
    }
    if (risk.commit && !(facts.headCommit.startsWith(risk.commit) || risk.commit.startsWith(facts.headCommit))) {
      items.push(`Risk was assessed at \`${risk.commit.slice(0, 7)}\`, not the branch head \`${facts.headCommit.slice(0, 7)}\`.`);
    }
  }

  if (gates.state === "unreadable") items.push(`Gate history \`${gates.source}\` could not be read (${inline(gates.error)}).`);
  if (gates.state === "read") {
    for (const g of gates.gates) {
      if (!gatePassed(g.status)) items.push(`Gate **${inline(g.stage)}** did not pass (${inline(g.status)})${g.detail ? `: ${inline(g.detail)}` : ""}.`);
      else if (g.attempts > 1) items.push(`Gate **${inline(g.stage)}** needed ${g.attempts - 1} ${g.attempts === 2 ? "retry" : "retries"}${g.detail ? `: ${inline(g.detail)}` : ""}.`);
    }
  }

  const head = facts.headCommit.slice(0, 7);
  if (ci.state === "missing") items.push("No CI result: `ci/last-run.json` does not exist. Run `npm run ci`.");
  else if (ci.state === "unreadable") items.push(`\`ci/last-run.json\` could not be read (${ci.error}).`);
  else {
    if (ci.status !== "pass") items.push(`CI failed: ${ci.steps.filter((s) => s.status !== "pass").map((s) => s.step).join(", ") || ci.status}.`);
    if (!facts.headCommit.startsWith(ci.commit) || ci.commit === "") items.push(`CI result is for commit \`${ci.commit || "unknown"}\`, not the branch head \`${head}\`.`);
  }

  if (!check.atHead.ran) items.push(`The tests could not be run at the branch head: ${check.atHead.error ?? "no result"}.`);
  const failingAtHead = check.atHead.tests.filter((t) => t.status === "failed");
  if (failingAtHead.length > 0) items.push(`${failingAtHead.length} test(s) fail at the branch head: ${failingAtHead.map((t) => code(t.name)).join(", ")}.`);
  if (check.atHead.failedFiles.length > 0) items.push(`Test file(s) fail to load at the branch head: ${check.atHead.failedFiles.map(code).join(", ")}.`);
  const skippedAtHead = check.atHead.tests.filter((t) => t.status === "skipped");
  if (skippedAtHead.length > 0) items.push(`${skippedAtHead.length} test(s) skipped at the branch head.`);
  if (check.revertedFiles.length === 0) items.push("The branch changes no non-test file, so no test can fail when the change is reverted.");
  if (!check.branchUnchanged) items.push("The branch's HEAD or working tree changed while the revert check ran. Rerun the proof writer.");
  if (facts.dirty.length > 0) items.push(`${facts.dirty.length} uncommitted change(s) in the working tree; they are not part of this proof.`);

  const guarded = facts.changed.filter((f) => GUARDED_PATHS.some((g) => (g.endsWith("/") ? f.path.startsWith(g) || f.fromPath?.startsWith(g) : f.path === g || f.fromPath === g)));
  if (guarded.length > 0) items.push(`Touches guarded or config files: ${guarded.map((f) => code(f.path)).join(", ")}.`);
  for (const line of facts.skippedOrFocused) items.push(`Adds a skipped or focused test: ${code(line)}.`);
  if (facts.removedTestLines.length > 0) items.push(`Removes or rewrites tests: ${facts.removedTestLines.map(code).join(", ")}.`);

  for (const c of r.criteria) {
    const id = `**${c.criterion.id}**`;
    if (c.criterion.idProblem === "no id in the spec") items.push(`${id}: the spec gives this criterion no id, so it was numbered by position and only the proof map can link tests to it.`);
    if (c.criterion.idProblem === "id repeated in the spec") items.push(`${id}: the spec uses this id more than once, so only the proof map can link tests to it.`);
    if (c.status === "load-only") items.push(`${id}: its test(s) only fail without the change because their file no longer loads, which doesn't show the behaviour depends on the change.`);
    if (c.status === "unproven") items.push(`${id} has no proof${c.note ? " (only a note, which is not proof)" : ""}.`);
    if (c.status === "failing") items.push(`${id}: a test linked to it fails at the branch head.`);
    if (c.status === "passes-without-change") items.push(`${id}: its test(s) also pass with the change reverted, so they do not prove it.`);
    if (c.status === "record-only") items.push(`${id} rests on a record, not a test: check the record.`);
    if (c.missing.length > 0) items.push(`${id} cites evidence that does not exist or can't be used: ${c.missing.map(inline).join(", ")}.`);
  }

  for (const s of [...r.scenarios, ...r.explorations]) if (!s.exists) items.push(`Record ${code(s.path)} was given but ${s.refused ? `was refused: ${s.refused}` : "does not exist"}.`);
  if (r.openFinds.length > 0) items.push(`${r.openFinds.length} exploration find(s) left open (see below).`);
  return items;
}

const STATUS_LABEL: Record<ProofStatus, string> = {
  proven: "✅ Proven",
  "load-only": "🟡 Load failure only",
  "record-only": "🟡 Record only",
  "passes-without-change": "❌ Not proven",
  failing: "❌ Failing",
  unproven: "❌ Unproven",
};

export function renderMarkdown(r: Report): string {
  const out: string[] = [];
  const { facts, check } = r;
  const head = facts.headCommit.slice(0, 7);
  const base = facts.baseCommit.slice(0, 7);
  const count = (s: ProofStatus) => r.criteria.filter((c) => c.status === s).length;
  const notProven = r.criteria.length - count("proven") - count("record-only") - count("load-only");

  out.push(`# ${r.ticket}: proof for review`, "");
  out.push(`Branch \`${facts.head}\` at \`${head}\`, compared with \`${facts.base}\` at \`${base}\`. Spec: \`${r.specPath}\`.`, "");
  out.push(`**Risk:** ${riskLine(r.risk)}`, "");
  if (r.risk.state === "assessed" && r.risk.reasons.length > 0) {
    for (const reason of r.risk.reasons) out.push(`- ${reason.tier ? `${reason.tier}${reason.source === "model" ? " (model)" : ""}: ` : ""}${inline(reason.reason)}${reason.files.length ? ` (${reason.files.map(code).join(", ")})` : ""}`);
    out.push("");
  }
  out.push(
    `**Criteria:** ${count("proven")} of ${r.criteria.length} proven by a test that fails when the change is reverted` +
      (count("load-only") ? `, ${count("load-only")} only by a test file that no longer loads` : "") +
      (count("record-only") ? `, ${count("record-only")} on record only` : "") +
      (notProven ? `, **${notProven} not proven**` : "") +
      ".",
    "",
  );

  out.push("## Look here", "");
  if (r.lookHere.length === 0) out.push("Nothing unusual found.");
  for (const item of r.lookHere) out.push(`- ${item.replace(/[\r\n]+/g, " ")}`);
  out.push("");

  out.push("## Acceptance criteria", "");
  if (r.criteria.length > 0) {
    out.push("| | Criterion | Status | Proof |", "| --- | --- | --- | --- |");
    for (const c of r.criteria) out.push(`| ${cell(c.criterion.id)} | ${cell(shorten(c.criterion.text, 140))} | ${STATUS_LABEL[c.status]} | ${proofCell(c)} |`);
    out.push("");
  } else {
    out.push("None found in the spec.", "");
  }

  out.push("## How this was checked", "");
  out.push(`- **Tests at head:** ${runLine(check.atHead)} in a clean copy of \`${head}\`.`);
  if (check.revertedFiles.length > 0) {
    out.push(
      `- **Revert check:** every non-test file the branch changed (${check.revertedFiles.length}, all commits since \`${base}\` at once) was put back to \`${base}\` and the tests rerun: ${runLine(check.reverted)}. ` +
        `A test proves a criterion only if it passes at head and fails here.`,
    );
  } else {
    out.push("- **Revert check:** not possible, the branch changes no non-test file.");
  }
  out.push(`- **Branch left unchanged by the check:** ${check.branchUnchanged ? "yes (HEAD and `git status` identical before and after)" : "**no**"}.`);
  out.push(`- **CI:** ${ciLine(r.ci, facts.headCommit)}`);
  for (const s of r.scenarios) out.push(`- **Scenario** ${recordLine(s)}`);
  for (const e of r.explorations) out.push(`- **Exploration** ${recordLine(e)}`);
  out.push("");

  if (r.gates.state === "read" && r.gates.gates.length > 0) {
    out.push("## Gate history", "", "| Stage | Attempts | Result |", "| --- | --- | --- |");
    for (const g of r.gates.gates) out.push(`| ${cell(g.stage)} | ${g.attempts} | ${cell(g.status + (g.detail ? `: ${shorten(g.detail, 120)}` : ""))} |`);
    out.push("");
  }

  if (r.openFinds.length > 0) {
    out.push("## Exploration finds not fixed on this branch", "");
    for (const f of r.openFinds) out.push(`- ${inline(f.summary)}${f.record ? ` (${code(f.record)})` : ""}`);
    out.push("");
  }

  out.push(`<details><summary>Changed files (${facts.changed.length})</summary>`, "");
  for (const f of facts.changed) out.push(`- ${f.status} ${code(f.path)}${f.fromPath ? ` (from ${code(f.fromPath)})` : ""}`);
  out.push("", "</details>", "");
  out.push("_Written by `npm run pr-proof`. Every proof above is a test run or a file on the branch or in `var/`; nothing is a summary._", "");
  return out.join("\n");
}

function riskLine(risk: Risk): string {
  if (risk.state === "assessed") {
    const parts = [`from \`${risk.source}\``];
    if (risk.ruleTier && risk.ruleTier !== risk.tier) parts.push(`rules alone: ${risk.ruleTier}`);
    if (risk.judgment === "pending") parts.push("model judgment pending, so this is a lower bound");
    return `**${risk.tier}** (${parts.join("; ")})`;
  }
  if (risk.state === "unreadable") return `**unrated** (\`${risk.source}\` unreadable)`;
  return "**not assessed**";
}

function proofCell(c: CriterionProof): string {
  const parts: string[] = [];
  for (const t of c.tests) {
    const verdict =
      t.atHead === "passed" && t.reverted === "failed"
        ? "passes, fails when reverted"
        : t.atHead === "passed" && t.reverted === "failed to load"
          ? "passes; its file fails to load when reverted"
          : t.atHead === "passed"
            ? `passes, still ${t.reverted} when reverted`
            : `${t.atHead} at head`;
    parts.push(`${code(`${t.test.file} > ${t.test.name}`)}: ${verdict}`);
  }
  for (const rec of c.records) parts.push(rec.exists ? `record ${code(rec.path)}` : `record ${code(rec.path)} (${rec.refused ? "refused" : "missing"})`);
  for (const m of c.missing.filter((m) => m.startsWith("test"))) parts.push(`${inline(m)} (not found)`);
  if (c.note) parts.push(`note (not proof): ${inline(shorten(c.note, 120))}`);
  return parts.length ? parts.join("<br>") : "none";
}

function runLine(run: { ran: boolean; tests: TestCase[]; failedFiles: string[]; error?: string }): string {
  if (!run.ran) return `could not run (${shorten(run.error ?? "no result", 120)})`;
  const n = (s: TestStatus) => run.tests.filter((t) => t.status === s).length;
  const parts = [`${n("passed")} passed`, `${n("failed")} failed`];
  if (n("skipped")) parts.push(`${n("skipped")} skipped`);
  if (run.failedFiles.length) parts.push(`${run.failedFiles.length} file(s) failed to load`);
  return parts.join(", ");
}

function ciLine(ci: CiResult, headCommit: string): string {
  if (ci.state === "missing") return "no `ci/last-run.json`.";
  if (ci.state === "unreadable") return "`ci/last-run.json` unreadable.";
  const matches = ci.commit !== "" && headCommit.startsWith(ci.commit);
  const steps = ci.steps.map((s) => `${s.step} ${s.status}`).join(", ");
  return `\`ci/last-run.json\` says **${ci.status}** at \`${ci.commit}\` (${matches ? "the branch head" : "**not** the branch head"})${steps ? `: ${steps}` : ""}${ci.startedAt ? `, started ${ci.startedAt}` : ""}.`;
}

function recordLine(r: RecordSummary): string {
  if (!r.exists) return `\`${r.path}\`: **missing**.`;
  const files = r.files.map((f) => {
    const statuses = Object.entries(f.statusCounts)
      .map(([s, n]) => `${n}× ${s}`)
      .join(", ");
    return `${f.name} ${f.lines} lines${statuses ? ` (${statuses})` : ""}`;
  });
  return `\`${r.path}\`: ${files.join("; ") || "empty"}.`;
}

/**
 * Text from outside (spec, test names, gate details, reasons, finds) goes in
 * on one line with HTML and Markdown block syntax defused, so it can't add
 * rows, headings or comments that hide the real content.
 */
export function inline(s: string): string {
  return s
    .replace(/[\r\n]+/g, " ")
    .replace(/</g, "&lt;")
    .replace(/\|/g, "\\|");
}

function code(s: string): string {
  const flat = s.replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
  const ticks = flat.includes("`") ? "``" : "`";
  return `${ticks}${ticks === "``" ? " " : ""}${flat}${ticks === "``" ? " " : ""}${ticks}`;
}

function cell(s: string): string {
  return inline(s);
}

function shorten(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
