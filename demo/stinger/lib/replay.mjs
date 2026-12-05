// Plays a baked run back in the terminal with its real timeline, compressed.
//   node replay.mjs <baked dir> [--speed 20] [--stage 1-spec]
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bold, clock, cyan, dim, linesFor } from "./fmt.mjs";

const dir = process.argv[2];
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const speed = Number(arg("--speed", "25"));
const maxGap = Number(arg("--max-gap", "1500")); // never sit silent longer than this (ms, wall clock)
const only = arg("--stage", null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const titles = {
  "1-spec": "Intent, spec and plan (intent-writing, spec-writing, plan-writing)",
  "2-build": "Build it and prove it (agent-proof), fresh session",
  "3-review": "Independent review and PR description (pr-evidence), fresh session",
};

for (const stage of Object.keys(titles)) {
  if (only && only !== stage) continue;
  const f = join(dir, `${stage}.jsonl`);
  if (!existsSync(f)) continue;
  console.log(`\n${cyan(`━━ Stage ${stage[0]}`)}  ${bold(titles[stage])}`);
  let prev = 0;
  for (const line of readFileSync(f, "utf8").split("\n").filter(Boolean)) {
    const { t, m } = JSON.parse(line);
    const out = linesFor(m);
    if (!out.length) continue;
    await sleep(Math.min((t - prev) / speed, maxGap));
    prev = t;
    for (const l of out) console.log(`${dim(clock(t))} ${l}`);
  }
}
