// Plays one recorded claude -p session (stamp.mjs output) back with its real
// timeline, compressed.   node replay-stage.mjs <file.jsonl> [--speed 15]
import { readFileSync } from "node:fs";
import { clock, dim, linesFor } from "./fmt.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const speed = Number(arg("--speed", "15"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let prev = 0;
for (const line of readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean)) {
  const { t, m } = JSON.parse(line);
  const out = linesFor(m);
  if (!out.length) continue;
  await sleep(Math.min((t - prev) / speed, 1500));
  prev = t;
  for (const l of out) console.log(`${dim(clock(t))} ${l}`);
}
