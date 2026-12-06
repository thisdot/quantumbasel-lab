// Compares vitest JSON results for the same test files run on the old code and
// the new code. A test that already passed on the old code proves nothing.
import { existsSync, readFileSync } from "node:fs";

const load = (f) => {
  const map = new Map();
  if (!existsSync(f)) return map;
  for (const file of JSON.parse(readFileSync(f, "utf8")).testResults ?? [])
    for (const a of file.assertionResults ?? []) map.set(a.fullName ?? a.title, a.status);
  // A file that fails to load on the old code (new imports) fails every test in it.
  return map;
};
const before = load(process.argv[2]);
const after = load(process.argv[3]);
let proving = 0, weak = 0, failing = 0, unloadable = 0;
const rows = [];
for (const [name, a] of after) {
  const b = before.get(name) ?? "failed (doesn't load)";
  const verdict = a !== "passed" ? "❌ fails on the branch" : !before.has(name) ? "⚠️ doesn't load on the old code (imports new code), passes after: not proof of behavior" : b === "passed" ? "➖ passes either way: guards existing behavior, doesn't prove the change" : "✅ fails before, passes after";
  if (a !== "passed") failing++; else if (!before.has(name)) unloadable++; else if (b === "passed") weak++; else proving++;
  rows.push(`| ${name.replace(/\|/g, "\\|")} | ${b} | ${a} | ${verdict} |`);
}
const unloaded = [...after.keys()].filter((n) => !before.has(n)).length;
if (unloaded) console.log(`${unloaded} of these tests import code that only exists on the branch, so on the old code they fail to load rather than fail on behavior.\n`);
console.log(`The branch's new and changed tests, run on the code before the change and after it: **${proving} prove the change**, ${unloadable} can't load on the old code, ${weak} pass either way, ${failing} fail on the branch.`);
console.log();
console.log("| Test | Before | After | |");
console.log("| --- | --- | --- | --- |");
for (const r of rows) console.log(r);
