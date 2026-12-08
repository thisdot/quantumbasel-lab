#!/usr/bin/env node
// Runs after every Write or Edit while the spec-writing skill is in use (see the
// hook in SKILL.md). Ignores every file but intent/<ticket>/spec.md. When the spec
// is over the limit, exit 2 sends the message below back to Claude.
//   node check-spec-length.mjs < hook-input.json
//   node check-spec-length.mjs intent/ENG-118/spec.md      (by hand)
import fs from "node:fs";
import path from "node:path";

const LIMIT = 8000;

let file = process.argv[2];
if (!file) {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, "utf8")); } catch { process.exit(0); }
  const p = input.tool_input?.file_path;
  if (!p) process.exit(0);
  file = path.resolve(input.cwd ?? process.cwd(), p);
}
if (!/(^|[\\/])intent[\\/][^\\/]+[\\/]spec\.md$/.test(file) || !fs.existsSync(file)) process.exit(0);

const length = fs.readFileSync(file, "utf8").length;
if (length <= LIMIT) process.exit(0);

const over = length - LIMIT;
const share = Math.ceil((over / length) * 100);
const n = (x) => x.toLocaleString("en-US");
console.error(
  `${path.relative(process.cwd(), file) || file} is ${n(length)} characters; the limit is ${n(LIMIT)}. ` +
  `Cut at least ${n(over)} (about ${share}%) and write the whole file again. ` +
  `Cut words, not coverage: one short sentence per requirement or acceptance criterion, ` +
  `no restating the ticket or the vendor docs, no background, no implementation detail.`
);
process.exit(2);
