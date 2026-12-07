// Builds the eval's cases for claude plugin eval, one per ticket in tickets.txt.
//   node build-cases.mjs <eval dir> <out dir> <files dir>
// Run from the repo root; run-evals.sh calls it for you.
//
// The eval keeps one prompt.md and one graders/ folder for all its tickets.
// {{TICKET}} (e.g. ENG-118) and {{TICKET_FILE}} (e.g. tickets/ENG-118-checkout-consent.md)
// are filled in per ticket. Each case's workspace gets the ticket, the files its
// `links:` line names, docs/vendors/ and gates/spec-criteria.md, copied from this repo.
import fs from "node:fs";
import path from "node:path";

const [src, out, files] = process.argv.slice(2);
if (!src || !out || !files) {
  console.error("usage: node build-cases.mjs <eval dir> <out dir> <files dir>");
  process.exit(2);
}
const fail = (msg) => { console.error(`${src}: ${msg}`); process.exit(2); };

const tickets = fs.readFileSync(path.join(src, "tickets.txt"), "utf8")
  .split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
if (tickets.length === 0) fail("tickets.txt lists no tickets");
const prompt = fs.readFileSync(path.join(src, "prompt.md"), "utf8");
const graderDir = path.join(src, "graders");
const graders = fs.existsSync(graderDir) ? fs.readdirSync(graderDir).filter((f) => f.endsWith(".md")) : [];
if (graders.length === 0) fail("graders/ has no .md graders");

const fill = (text, id, ticketFile) => text.replaceAll("{{TICKET}}", id).replaceAll("{{TICKET_FILE}}", ticketFile);
const copy = (rel, dest) => {
  if (!fs.existsSync(rel)) fail(`${rel} doesn't exist`);
  fs.cpSync(rel, path.join(dest, rel), { recursive: true });
};

for (const id of tickets) {
  const matches = fs.readdirSync("tickets").filter((f) => f.startsWith(`${id}-`) && f.endsWith(".md"));
  if (matches.length !== 1) fail(`expected one tickets/${id}-*.md, found ${matches.length}`);
  const ticketFile = `tickets/${matches[0]}`;
  const links = (fs.readFileSync(ticketFile, "utf8").match(/^links:\s*\[(.*)\]\s*$/m)?.[1] ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean);

  const ws = path.resolve(files, id);
  for (const rel of [ticketFile, ...links, "docs/vendors", "gates/spec-criteria.md"]) copy(rel, ws);

  const dir = path.join(out, id);
  fs.mkdirSync(path.join(dir, "graders"), { recursive: true });
  fs.writeFileSync(path.join(dir, "case.yaml"),
    `schema_version: "1.1"\nname: ${id}\ncontext:\n  scaffold_script: scaffold.sh\n`);
  fs.writeFileSync(path.join(dir, "scaffold.sh"),
    `#!/usr/bin/env bash\n# Copies ${id}'s ticket, its linked files, docs/vendors/ and gates/spec-criteria.md into the empty workspace.\nset -euo pipefail\ncp -R '${ws}/.' .\n`);
  fs.writeFileSync(path.join(dir, "prompt.md"), fill(prompt, id, ticketFile));
  for (const g of graders) {
    fs.writeFileSync(path.join(dir, "graders", g), fill(fs.readFileSync(path.join(graderDir, g), "utf8"), id, ticketFile));
  }
}
