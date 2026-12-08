/**
 * Drive the lab one step at a time, in the spirit of `stripe trigger`.
 *
 *   npm run -s explore -- help
 *   npm run -s explore -- trigger checkout.session.completed --promotions opt_in
 *   npm run -s explore -- advance 2m
 *   npm run -s explore -- state --json
 *
 * See src/explore/session.ts for how state carries across commands.
 */
import { runCommand } from "./session.js";

const result = await runCommand(process.argv.slice(2), { root: process.cwd() });
const json = process.argv.includes("--json");
const out = json ? JSON.stringify(result.json, null, 2) : result.text;
if (result.exitCode === 2 && !json) console.error(out);
else console.log(out);
process.exitCode = result.exitCode;
