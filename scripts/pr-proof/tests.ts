/**
 * Runs the test suite with vitest's JSON reporter and reads the result.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type TestStatus = "passed" | "failed" | "skipped";

export interface TestCase {
  file: string;
  /** "describe > ... > title" */
  name: string;
  status: TestStatus;
}

export interface TestRun {
  /** False when the runner itself could not produce a result. */
  ran: boolean;
  tests: TestCase[];
  /** Test files that failed to load (for example an import the revert removed). */
  failedFiles: string[];
  error?: string;
}

export function runVitest(dir: string): TestRun {
  const outDir = mkdtempSync(join(tmpdir(), "pr-proof-vitest-"));
  const outFile = join(outDir, "result.json");
  try {
    const result = spawnSync("npx", ["vitest", "run", "--reporter=json", `--outputFile=${outFile}`], {
      cwd: dir,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    if (!existsSync(outFile)) {
      return { ran: false, tests: [], failedFiles: [], error: (result.stderr || result.stdout || "vitest wrote no result").slice(-2000) };
    }
    return parseVitestJson(readFileSync(outFile, "utf8"), dir);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

interface VitestJson {
  testResults?: Array<{
    name?: string;
    status?: string;
    message?: string;
    assertionResults?: Array<{ ancestorTitles?: string[]; title?: string; status?: string }>;
  }>;
}

export function parseVitestJson(json: string, root: string): TestRun {
  const data = JSON.parse(json) as VitestJson;
  const tests: TestCase[] = [];
  const failedFiles: string[] = [];
  for (const file of data.testResults ?? []) {
    const path = relative(file.name ?? "", root);
    const cases = file.assertionResults ?? [];
    if (cases.length === 0 && file.status === "failed") failedFiles.push(path);
    for (const c of cases) {
      tests.push({
        file: path,
        name: [...(c.ancestorTitles ?? []), c.title ?? ""].filter(Boolean).join(" > "),
        status: c.status === "passed" ? "passed" : c.status === "failed" ? "failed" : "skipped",
      });
    }
  }
  return { ran: true, tests, failedFiles };
}

function relative(path: string, root: string): string {
  const prefix = root.endsWith("/") ? root : `${root}/`;
  if (path.startsWith(prefix)) return path.slice(prefix.length);
  // macOS temp folders resolve through /private
  const privatePrefix = `/private${prefix}`;
  if (path.startsWith(privatePrefix)) return path.slice(privatePrefix.length);
  return path;
}

export type Outcome = TestStatus | "failed to load" | "missing";

/**
 * The outcome of one named test in a run. A file that failed to load is
 * kept apart from a failed assertion: every test in that file "fails",
 * including ones that never depended on the change.
 */
export function outcome(run: TestRun, test: TestCase): Outcome {
  const found = run.tests.find((t) => t.file === test.file && t.name === test.name);
  if (found) return found.status;
  if (run.failedFiles.includes(test.file)) return "failed to load";
  return "missing";
}
