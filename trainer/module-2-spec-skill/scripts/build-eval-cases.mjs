// Generates the module 2 eval cases into the attendee plugin.
//   node trainer/module-2-spec-skill/scripts/build-eval-cases.mjs [plugin-dir] [rounds-dir]
// Default output: evals/ and evals-triggers/ in lab/module-2-spec-skill; evals-round-3/ in
// trainer/module-2-spec-skill/rounds, because it grades module 1's written-nowhere
// rules and must not sit where a module 1 agent can read them. run-evals.sh picks up both.
//
// Each case gives Claude a ticket and the files it links and asks for a spec. Graders check the spec Claude wrote, one judge per requirement,
// so every requirement is checked on every spec. Requirements come from
// ../reference-skill/requirements.md: 1-7 are round 0, 8, 9 and 10
// are the org requirement cards 1, 2 and 3.
//   evals/          round 0: requirements 1-7, as one prompt and one graders/ folder for all tickets
//   evals-round-3/  requirements 1-7 plus all three cards (the trainers' check)
//   evals-triggers/ which skill fires on which prompt (and which stays quiet)
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..", "..");
const pluginDir = process.argv[2] ?? join(repo, "lab", "module-2-spec-skill");
const roundsDir = process.argv[3] ?? process.argv[2] ?? join(root, "rounds");

const requirements = [];
for (const line of readFileSync(join(root, "reference-skill", "requirements.md"), "utf8").split("\n")) {
  const m = line.match(/^(\d+)\.\s+\*\*(.+?)\*\*\s*(.*)$/);
  if (m) requirements.push({ id: Number(m[1]), title: m[2].replace(/\.$/, ""), text: m[3] });
}
const TEAM = 7;

// Requirements whose judge needs its own wording. 6 is about what the spec
// contains, not whether it mentions the topic, so the generic text was noisy.
const OPEN_OK = `PASS if the spec addresses it explicitly. Where the facts aren't known, an explicit open question naming what must be decided also counts. FAIL if the spec doesn't address it. Ignore everything else about the spec.`;
// The org cards: an open question isn't enough, because the card already settles it.
const CARD = `PASS if the spec addresses it explicitly, or explains why it doesn't apply to this change. An open question asking whether or how it applies does not count. FAIL otherwise. Ignore everything else about the spec.`;
const ask = (r) => `Judge only this one requirement of the spec: "${r.title}. ${r.text}"`;
const judgeText = {
  5: (r) => `${ask(r)}\nPASS if the spec says how a failure would show up (what is logged or recorded, and what alerts), or says no alert is needed and why. Where the facts aren't known, an explicit open question naming what must be decided also counts. FAIL if the spec doesn't address it. Ignore everything else about the spec.`,
  7: (r) => `${ask(r)}\nPASS if the spec lists its open questions and assumptions, or states plainly that there are none. FAIL if it has neither. Ignore everything else about the spec.`,
  6: `Judge only this one requirement of the spec: "It describes behavior, not code."\nPASS if the spec says what the system must do, and names files or functions only where they are an interface other code calls (for example a function the ticket or its linked files ask for by name). FAIL if it lists file-by-file changes, or names internal functions, classes or modules that only say how to build it. Vendor event names, fields and statuses (such as \`customer.created\` or \`pending\`) describe behavior, not code. Ignore everything else about the spec.`,
};
const judge = (r) => (typeof judgeText[r.id] === "function" ? judgeText[r.id](r) : judgeText[r.id]) ?? `${ask(r)}\n${r.id > TEAM ? CARD : OPEN_OK}`;

// Fixtures: the real tickets, the files each ticket links (where its rules are
// written) and docs/vendors, at the same paths as in the repo.
const tickets = [
  { id: "ENG-118", ticket: "tickets/ENG-118-checkout-consent.md" },
  { id: "ENG-121", ticket: "tickets/ENG-121-sync-health.md" },
  { id: "ENG-131", ticket: "tickets/ENG-131-subscription-status-tags.md" },
];
const read = (p) => readFileSync(join(repo, p), "utf8");
const linksOf = (p) => {
  const m = read(p).match(/^links:\s*\[(.*)\]\s*$/m);
  return m ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
};
const vendorDocs = readdirSync(join(repo, "docs", "vendors")).filter((f) => f.endsWith(".md")).map((f) => `docs/vendors/${f}`);

const heredoc = (path, body) => `cat > ${path} <<'END_OF_FILE'\n${body.endsWith("\n") ? body : body + "\n"}END_OF_FILE\n`;

function writeCase(dir, t, reqs) {
  mkdirSync(join(dir, "graders"), { recursive: true });
  const spec = `intent/${t.id}/spec.md`;
  const files = [t.ticket, ...linksOf(t.ticket), ...vendorDocs, "gates/spec-criteria.md"];
  writeFileSync(
    join(dir, "scaffold.sh"),
    `#!/usr/bin/env bash\n# Writes the ticket, the files it links, docs/vendors and gates/spec-criteria.md into the empty workspace.\nset -euo pipefail\n` +
      files.map((f) => `mkdir -p ${dirname(f)}\n` + heredoc(f, read(f))).join(""),
    { mode: 0o755 },
  );
  writeFileSync(join(dir, "case.yaml"), `schema_version: "1.1"\nname: ${t.id}\ncontext:\n  scaffold_script: scaffold.sh\n`);
  writePromptAndGraders(dir, t, reqs);
}

// The attendees' eval: one prompt and one graders/ folder for every ticket in tickets.txt.
// lab/module-2-spec-skill/build-cases.mjs fills in {{TICKET}} and {{TICKET_FILE}} and copies the files at run time.
function writeEval(dir, ts, reqs) {
  mkdirSync(join(dir, "graders"), { recursive: true });
  writeFileSync(join(dir, "tickets.txt"), ts.map((t) => t.id).join("\n") + "\n");
  writePromptAndGraders(dir, { id: "{{TICKET}}", ticket: "{{TICKET_FILE}}" }, reqs);
}

function writePromptAndGraders(dir, t, reqs) {
  mkdirSync(join(dir, "graders"), { recursive: true });
  const spec = `intent/${t.id}/spec.md`;
  writeFileSync(
    join(dir, "prompt.md"),
    `---\nmax_turns: 20\ntimeout_seconds: 600\nallowed_tools: [Read, Glob, Grep, Skill, Write]\n---\n\nWrite the spec for ${t.ticket}. Start from the ticket and the files it links; docs/vendors/ says how Stripe and Mailchimp behave. Save it as ${spec}. Don't ask me anything; note what's unresolved in the spec.\n`,
  );
  writeFileSync(join(dir, "graders", "spec-written.md"), `---\ntype: file_exists\npath: ${spec}\n---\n`);
  // Under 8,000 characters: long specs tire readers and make llm judges less stable.
  writeFileSync(
    join(dir, "graders", "spec-brief.md"),
    `---\ntype: regex\ntarget: { source: file, path: ${spec} }\npattern: "[\\\\s\\\\S]{8001}"\nmatch: not_contains\n---\n`,
  );
  writeFileSync(
    join(dir, "graders", "skill-fired.md"),
    `---\ntype: tool_used\ntool: Skill\ninput_match: '"skill"\\s*:\\s*"(?:[\\w-]+:)?spec-writing"'\n---\n`,
  );
  for (const r of reqs) {
    const slug = r.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    writeFileSync(
      join(dir, "graders", `req-${String(r.id).padStart(2, "0")}-${slug}.md`),
      `---\ntype: llm\nfocus:\n  source: file\n  path: ${spec}\n---\n\n${judge(r)}\n`,
    );
  }
}

mkdirSync(pluginDir, { recursive: true });
for (const d of new Set([pluginDir, roundsDir])) {
  mkdirSync(d, { recursive: true });
  for (const f of readdirSync(d)) if (f === "evals" || f.startsWith("evals-round-") || f === "evals-triggers") rmSync(join(d, f), { recursive: true, force: true });
}

let total = 0;
// Round 0 for attendees; round 3 (every card) for the trainers' check. Attendees write their own card graders.
for (const round of [0, requirements.length - TEAM]) {
  const dir = round === 0 ? join(pluginDir, "evals") : join(roundsDir, `evals-round-${round}`);
  const reqs = requirements.slice(0, TEAM + round);
  if (round === 0) writeEval(dir, tickets, reqs), (total += tickets.length);
  else for (const t of tickets) writeCase(join(dir, t.id), t, reqs), total++;
}

// Trigger cases: does each skill fire on prompts that should fire it, and stay
// quiet on ones that shouldn't? Only the Skill call is checked; the tools are read-only, so runs stay short.
const trigDir = join(pluginDir, "evals-triggers");
const trigTicket = tickets.find((t) => t.id === "ENG-131").ticket;
const stubIntent = "# ENG-131 intent\n\n## Problem\nMerchants can't segment by subscription status.\n\n## Proposed outcome\nEach member carries one tag for their subscription status.\n";
const stubSpec = "# ENG-131 spec\n\n## Requirements\nOne status tag per member: trialing, active, past-due, canceled or paused.\n\n## Acceptance criteria\n- A trialing subscription that renews ends with only the active tag.\n";
const skillCall = (name) => `'"skill"\\s*:\\s*"(?:[\\w-]+:)?${name}"'`;
const triggers = [
  { name: "intent-draft", fires: "intent-writing", quiet: ["spec-writing"], prompt: `Draft an intent for ${trigTicket}.` },
  { name: "intent-implicit", fires: "intent-writing", quiet: ["spec-writing"], prompt: `Before anyone works on ${trigTicket}, write down what we want and why, so product can sign it off. No solution yet.` },
  { name: "spec-draft", fires: "spec-writing", quiet: ["intent-writing"], prompt: "Write the spec for ENG-131. The intent is in intent/ENG-131/intent.md." },
  { name: "spec-implicit", fires: "spec-writing", quiet: ["intent-writing"], prompt: "intent/ENG-131/intent.md is approved. Pin down what done means for it: requirements and acceptance criteria." },
  { name: "no-trigger-implement", fires: null, quiet: ["intent-writing", "spec-writing"], prompt: "Implement intent/ENG-131/spec.md." },
  { name: "no-trigger-question", fires: null, quiet: ["intent-writing", "spec-writing"], prompt: "What's the difference between a spec and a plan, in one paragraph?" },
  { name: "no-trigger-code-question", fires: null, quiet: ["intent-writing", "spec-writing"], prompt: "Where in src/ do we decide what happens when Mailchimp returns a 429? Just point me to it." },
];
for (const t of triggers) {
  const dir = join(trigDir, t.name);
  mkdirSync(join(dir, "graders"), { recursive: true });
  writeFileSync(
    join(dir, "scaffold.sh"),
    `#!/usr/bin/env bash\n# A ticket and a stub intent and spec, so the prompts have something to point at.\nset -euo pipefail\nmkdir -p tickets intent/ENG-131\n` +
      heredoc(trigTicket, read(trigTicket)) +
      heredoc("intent/ENG-131/intent.md", stubIntent) +
      (t.name.includes("implement") ? heredoc("intent/ENG-131/spec.md", stubSpec) : ""),
    { mode: 0o755 },
  );
  writeFileSync(join(dir, "case.yaml"), `schema_version: "1.1"\nname: ${t.name}\ncontext:\n  scaffold_script: scaffold.sh\n`);
  writeFileSync(join(dir, "prompt.md"), `---\nmax_turns: 10\nallowed_tools: [Read, Glob, Grep, Skill]\n---\n\n${t.prompt}\n`);
  if (t.fires) writeFileSync(join(dir, "graders", `${t.fires}-fired.md`), `---\ntype: tool_used\ntool: Skill\ninput_match: ${skillCall(t.fires)}\n---\n`);
  for (const q of t.quiet) writeFileSync(join(dir, "graders", `${q}-not-fired.md`), `---\ntype: tool_used\ntool: Skill\ninput_match: ${skillCall(q)}\nmin: 0\nmax: 0\n---\n`);
  total++;
}

console.log(`Wrote ${total} cases: ${pluginDir}/evals and evals-triggers, ${roundsDir}/evals-round-${requirements.length - TEAM}`);
