/**
 * Regenerates ops/logs and ops/metrics from scenarios and the 1-8 December
 * week (scripts/ops-week.ts), so the sample files match what the code
 * actually does. Maintainers only.
 *
 *   npx tsx scripts/generate-ops-data.ts
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createLabEnvironment } from "../src/lab-environment.js";
import { scenarios } from "../src/scenarios/index.js";
import { runWeek } from "./ops-week.js";

const runs = [
  { scenario: "checkout", start: "2026-11-24T07:30:00Z", log: "ops/logs/2026-11-24.jsonl" },
  { scenario: "black-friday", start: "2026-11-27T07:00:00Z", log: "ops/logs/2026-11-27.jsonl" },
];
const keys = [
  "webhook.queued",
  "queue.event.processed",
  "queue.event.ignored",
  "sync.customer.upserted",
  "sync.checkout.upserted",
  "sync.payment.recorded",
];

mkdirSync("ops/logs", { recursive: true });
mkdirSync("ops/metrics", { recursive: true });
const rows = ["date," + keys.join(",")];
const log = console.log;

for (const run of runs) {
  rmSync(run.log, { force: true });
  const scenario = scenarios.find((s) => s.name === run.scenario)!;
  const env = createLabEnvironment({
    start: new Date(run.start),
    logFile: run.log,
    mailchimp: { requestsPerMinute: scenario.mailchimpRequestsPerMinute ?? 60 },
  });
  console.log = () => {};
  await scenario.run(env);
  console.log = log;
  rows.push([run.start.slice(0, 10), ...keys.map((k) => env.app.metrics.get(k))].join(","));
}

// 1-8 December: a week of everyday traffic and incidents, one log file per day.
console.log = () => {};
const week = await runWeek(keys);
console.log = log;
for (const [date, row] of week.days) rows.push([date, ...keys.map((k) => row[k])].join(","));
for (const fact of week.facts) console.log(fact);

writeFileSync("ops/metrics/daily.csv", rows.join("\n") + "\n");
console.log("ops/logs and ops/metrics regenerated");
