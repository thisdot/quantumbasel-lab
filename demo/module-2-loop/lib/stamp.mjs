// Reads Claude Code stream-json on stdin, prints readable progress, and saves
// every message with its time offset so replay.mjs can play the run back.
//   claude -p ... --output-format stream-json --verbose | node stamp.mjs <out.jsonl>
import { appendFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { clock, dim, linesFor } from "./fmt.mjs";

const out = process.argv[2];
writeFileSync(out, "");
const start = Date.now();
let last;
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  let m;
  try { m = JSON.parse(line); } catch { console.log(dim(line)); continue; }
  // Keep the transcript, minus API-price estimates (this runs on a subscription).
  delete m.total_cost_usd; delete m.modelUsage; if (m.usage) delete m.usage.cost_usd;
  const t = Date.now() - start;
  appendFileSync(out, JSON.stringify({ t, m }) + "\n");
  for (const l of linesFor(m)) console.log(`${dim(clock(t))} ${l}`);
  if (m.type === "result") last = m;
}
process.exit(last && !last.is_error ? 0 : 1);
