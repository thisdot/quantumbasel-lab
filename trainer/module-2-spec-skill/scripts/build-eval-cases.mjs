// Generates the module 2 lecture's trigger cases into lab/module-2-spec-skill/evals-triggers.
//   node trainer/module-2-spec-skill/scripts/build-eval-cases.mjs [plugin-dir]
// The exercise's own eval (evals/ENG-118/ at the repo root) is hand-written, not generated.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..", "..");
const pluginDir = process.argv[2] ?? join(repo, "lab", "module-2-spec-skill");
const read = (p) => readFileSync(join(repo, p), "utf8");
const heredoc = (path, body) => `cat > ${path} <<'END_OF_FILE'\n${body.endsWith("\n") ? body : body + "\n"}END_OF_FILE\n`;

let total = 0;
// Trigger cases: does each skill fire on prompts that should fire it, and stay
// quiet on ones that shouldn't? Only the Skill call is checked; the tools are read-only, so runs stay short.
const trigDir = join(pluginDir, "evals-triggers");
rmSync(trigDir, { recursive: true, force: true });
const trigTicket = "tickets/ENG-131-subscription-status-tags.md";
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

console.log(`Wrote ${total} trigger cases to ${trigDir}`);
