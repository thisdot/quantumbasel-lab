/**
 * The CI checks at the branch head. The proof writer runs them itself, in its
 * throwaway copy of the head, so the PR never cites a CI result from another
 * commit and nobody has to run `npm run ci` first. The steps come from the
 * branch's own `ci/run.sh`; its `test` step is left out (`CI_SKIP=test`)
 * because the revert check already runs the tests at head.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readCi, type CiResult } from "./inputs.js";
import type { TestRun } from "./tests.js";

export type CheckRunner = (dir: string) => CiResult;

export function runCiChecks(dir: string): CiResult {
  if (!existsSync(join(dir, "ci", "run.sh"))) return { state: "missing" };
  const env: NodeJS.ProcessEnv = { ...process.env, CI_SKIP: "test", GIT_DIR: join(dir, ".no-git") };
  delete env.FAKES_BASE;
  spawnSync("bash", ["ci/run.sh"], { cwd: dir, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return readCi(join(dir, "ci", "last-run.json"));
}

/** The checks plus the head test run as one CI result for the branch head. */
export function ciAtHead(checks: CiResult, atHead: TestRun, headCommit: string): CiResult {
  if (checks.state !== "read") return checks;
  const testsPass = atHead.ran && atHead.failedFiles.length === 0 && !atHead.tests.some((t) => t.status === "failed");
  const steps = [...checks.steps.filter((s) => s.step !== "test"), { step: "test", status: testsPass ? "pass" : "fail" }];
  return {
    state: "read",
    status: steps.every((s) => s.status === "pass") ? "pass" : "fail",
    commit: headCommit.slice(0, 7),
    startedAt: checks.startedAt,
    steps,
  };
}
