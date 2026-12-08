/**
 * Run a scenario against the whole system in one process.
 *
 *   npm run scenario <name>        # checkout, subscriptions, black-friday
 *   npm run scenario list
 *
 * Everything the run did is written under var/<name>/:
 *   app.log.jsonl          the app's structured logs
 *   mailchimp.calls.jsonl  every request the app made to Mailchimp
 *   alerts.jsonl           alerts the app fired
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createLabEnvironment } from "./lab-environment.js";
import { scenarios } from "./scenarios/index.js";

const arg = process.argv[2];

if (!arg || arg === "list" || arg === "--list") {
  for (const s of scenarios) console.log(`${s.name.padEnd(12)} ${s.description}`);
  process.exit(arg ? 0 : 1);
}

const scenario = scenarios.find((s) => s.name === arg);
if (!scenario) {
  console.error(`Unknown scenario "${arg}". Try: npm run scenario list`);
  process.exit(1);
}

const out = join("var", scenario.name);
rmSync(out, { recursive: true, force: true });

const env = createLabEnvironment({
  logFile: join(out, "app.log.jsonl"),
  alertsFile: join(out, "alerts.jsonl"),
  mailchimp: { recordTo: join(out, "mailchimp.calls.jsonl"), requestsPerMinute: scenario.mailchimpRequestsPerMinute ?? 60 },
});

await scenario.run(env);
console.log(`\nWrote logs, Mailchimp calls and alerts to ${out}/`);
