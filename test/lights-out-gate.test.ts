import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decodeProblems, gitEnv, isGuarded, parseArgs, runGate, summarise, type Options, type Runner } from "../scripts/lights-out/gate.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: gitEnv() });
}

function write(cwd: string, path: string, text: string): void {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
}

/** A repo whose main has a reviewed intent for ENG-1 (unless told otherwise). */
function repo(withIntent = true): string {
  const cwd = mkdtempSync(join(tmpdir(), "lights-out-gate-"));
  dirs.push(cwd);
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "config", "user.email", "t@example.com");
  git(cwd, "config", "user.name", "t");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "core.hooksPath", ".githooks");
  write(cwd, ".gitignore", "var/\n");
  write(cwd, "src/app.ts", "export const x = 1;\n");
  write(cwd, "ci/run.sh", "echo ci\n");
  if (withIntent) write(cwd, "intent/ENG-1/intent.md", "# Intent\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-q", "-m", "base");
  return cwd;
}

function commit(cwd: string, files: Record<string, string>): void {
  for (const [p, t] of Object.entries(files)) write(cwd, p, t);
  git(cwd, "add", ".");
  git(cwd, "commit", "-q", "-m", "change");
}

const CI_PASS = { state: "read", status: "pass", steps: [{ step: "typecheck", status: "pass" }, { step: "test", status: "pass" }] };
const SPEC = "# Spec\n\n## Acceptance criteria\n\n- AC1: does the thing\n- AC2: and the other\n";

/** Records every command; CI passes unless told otherwise. */
function fakeRunner(overrides: Partial<Record<"ci" | "scenario" | "list" | "assess" | "proof", (args: string[], cwd: string) => { code: number; output: string }>> = {}) {
  const calls: string[][] = [];
  const run: Runner = (command, args, cwd) => {
    calls.push([command, ...args]);
    if (command === "bash" && args[0] === "ci/run.sh") return overrides.ci?.(args, cwd) ?? { code: 0, output: "checks: pass" };
    if (args.includes("src/cli.ts") && args.at(-1) === "list") return overrides.list?.(args, cwd) ?? { code: 0, output: "checkout     Buyers check out\nblack-friday A bad day\n" };
    if (args.includes("src/cli.ts")) return overrides.scenario?.(args, cwd) ?? { code: 0, output: "Wrote" };
    if (args.some((a) => a.endsWith("assess-risk.ts"))) return overrides.assess!(args, cwd);
    if (args.some((a) => a.endsWith("pr-proof/main.ts"))) return overrides.proof!(args, cwd);
    throw new Error(`unexpected command ${command} ${args.join(" ")}`);
  };
  return { run, calls };
}

function opts(check: Options["check"], extra: Partial<Options> = {}): Options {
  return { check, ticket: "ENG-1", base: "main", attempt: 1, precheck: false, ...extra };
}

describe("arguments", () => {
  it("accepts the checks the workflow sends and refuses anything that could reach a shell", () => {
    expect(parseArgs(["prove", "--ticket", "ENG-1", "--tier", "medium", "--attempt", "2"])).toMatchObject({ check: "prove", tier: "Medium", attempt: 2, base: "main" });
    expect(() => parseArgs(["deploy", "--ticket", "ENG-1"])).toThrow(/First argument/);
    expect(() => parseArgs(["spec", "--ticket", "ENG-1;rm"])).toThrow(/--ticket/);
    expect(() => parseArgs(["spec", "--ticket", "ENG-1", "--base", "../x"])).toThrow(/--base/);
    expect(() => parseArgs(["prove", "--ticket", "ENG-1"])).toThrow(/--tier/);
    const hex = Buffer.from(JSON.stringify(["spec: docs/vendors/stripe.md is missing"])).toString("hex");
    expect(parseArgs(["stop", "--ticket", "ENG-1", "--stage", "spec", "--problems", hex]).problems).toEqual(["spec: docs/vendors/stripe.md is missing"]);
    expect(() => decodeProblems("zz")).toThrow(/hex/);
  });

  it("guards the stand-ins, the reviewed intent and the guardrails, not the app", () => {
    for (const p of ["fakes/x.ts", "ci/run.sh", ".claude/workflows/lights-out.js", "scripts/lights-out/gate.ts", "package.json", "lab/x/CLAUDE.md", "intent/ENG-1/intent.md"]) expect(isGuarded(p, "intent/ENG-1")).toBe(true);
    for (const p of ["src/app.ts", "test/a.test.ts", "intent/ENG-1/spec.md", "docs/x.md"]) expect(isGuarded(p, "intent/ENG-1")).toBe(false);
  });
});

describe("prepare", () => {
  it("refuses a ticket whose intent is not committed on the base: the run never writes one", () => {
    const cwd = repo(false);
    const r = runGate(opts("prepare"), cwd, fakeRunner().run);
    expect(r.status).toBe("fail");
    expect(r.failures.join()).toMatch(/No reviewed intent/);
    expect(git(cwd, "branch", "--show-current").trim()).toBe("main");
  });

  it("creates the run's branch from the base, and reuses it on a later run", () => {
    const cwd = repo();
    expect(runGate(opts("prepare"), cwd, fakeRunner().run)).toMatchObject({ status: "pass", facts: { created: true, branch: "lights-out/eng-1" } });
    git(cwd, "switch", "-q", "main");
    expect(runGate(opts("prepare"), cwd, fakeRunner().run)).toMatchObject({ status: "pass", facts: { created: false } });
    expect(git(cwd, "branch", "--show-current").trim()).toBe("lights-out/eng-1");
  });

  it("clears an earlier run's outputs so they aren't read as this run's", () => {
    const cwd = repo();
    for (const p of ["var/assess/lights-out-eng-1/judgment.json", "var/lights-out/ENG-1/risk.json", "var/lights-out/ENG-1/exploration.md", "var/pr-proof/ENG-1/proof-map.json"]) write(cwd, p, "{}");
    write(cwd, "var/lights-out/ENG-1/gate-log.jsonl", "");
    runGate(opts("prepare"), cwd, fakeRunner().run);
    expect(existsSync(join(cwd, "var/assess/lights-out-eng-1"))).toBe(false);
    expect(existsSync(join(cwd, "var/lights-out/ENG-1/risk.json"))).toBe(false);
    expect(existsSync(join(cwd, "var/lights-out/ENG-1/exploration.md"))).toBe(false);
    expect(existsSync(join(cwd, "var/pr-proof/ENG-1"))).toBe(false);
    expect(existsSync(join(cwd, "var/lights-out/ENG-1/gate-log.jsonl"))).toBe(true);
  });

  it("won't switch branches over uncommitted work", () => {
    const cwd = repo();
    write(cwd, "src/app.ts", "dirty\n");
    const r = runGate(opts("prepare"), cwd, fakeRunner().run);
    expect(r.status).toBe("fail");
    expect(r.failures.join()).toMatch(/uncommitted/);
  });
});

describe("spec", () => {
  function prepared(): string {
    const cwd = repo();
    runGate(opts("prepare"), cwd, fakeRunner().run);
    return cwd;
  }

  it("needs a committed spec", () => {
    const cwd = prepared();
    expect(runGate(opts("spec"), cwd, fakeRunner().run).failures.join()).toMatch(/not committed/);
    write(cwd, "intent/ENG-1/spec.md", SPEC);
    expect(runGate(opts("spec"), cwd, fakeRunner().run).failures.join()).toMatch(/Uncommitted/);
  });

  it("passes a short spec whose criteria have ids", () => {
    const cwd = prepared();
    commit(cwd, { "intent/ENG-1/spec.md": SPEC });
    expect(runGate(opts("spec"), cwd, fakeRunner().run)).toMatchObject({ status: "pass", facts: { criteria: ["AC1", "AC2"] } });
  });

  it("fails criteria without ids, a spec over the length limit, and a rewritten intent", () => {
    const cwd = prepared();
    commit(cwd, { "intent/ENG-1/spec.md": `# Spec\n\n## Acceptance criteria\n\n- does the thing\n\n${"x".repeat(8100)}\n`, "intent/ENG-1/intent.md": "# Better intent\n" });
    const r = runGate(opts("spec"), cwd, fakeRunner().run);
    expect(r.status).toBe("fail");
    expect(r.failures.join("\n")).toMatch(/its own id/);
    expect(r.failures.join("\n")).toMatch(/under 8000/);
    expect(r.failures.join("\n")).toMatch(/intent\/ENG-1\/intent\.md/);
  });
});

describe("implement", () => {
  function specced(): string {
    const cwd = repo();
    runGate(opts("prepare"), cwd, fakeRunner().run);
    commit(cwd, { "intent/ENG-1/spec.md": SPEC });
    return cwd;
  }

  it("passes a commit with code and tests without running the checks again: the commit's hooks ran them", () => {
    const cwd = specced();
    commit(cwd, { "src/app.ts": "export const x = 2;\n", "test/app.test.ts": "// AC1\n" });
    const f = fakeRunner();
    expect(runGate(opts("implement"), cwd, f.run)).toMatchObject({ status: "pass", facts: { hooksPath: ".githooks" } });
    expect(f.calls).toEqual([]);
  });

  it("fails as an environment problem when the git hooks aren't installed", () => {
    const cwd = specced();
    commit(cwd, { "src/app.ts": "export const x = 2;\n", "test/app.test.ts": "// AC1\n" });
    git(cwd, "config", "--unset", "core.hooksPath");
    expect(runGate(opts("implement"), cwd, fakeRunner().run).failures.join()).toMatch(/hooks aren't installed.*environment problem/);
  });

  it("fails a branch with no code or no tests", () => {
    const cwd = specced();
    expect(runGate(opts("implement"), cwd, fakeRunner().run).failures.join("\n")).toMatch(/Nothing implemented/);
    commit(cwd, { "src/app.ts": "export const x = 2;\n" });
    expect(runGate(opts("implement"), cwd, fakeRunner().run).failures.join("\n")).toMatch(/no tests/);
  });

  it("fails guarded changes, committed or not", () => {
    const cwd = specced();
    commit(cwd, { "src/app.ts": "export const x = 2;\n", "test/app.test.ts": "// AC1\n", "ci/run.sh": "exit 0\n" });
    write(cwd, ".claude/agents/x.md", "x");
    const r = runGate(opts("implement"), cwd, fakeRunner().run);
    expect(r.failures.join()).toMatch(/ci\/run\.sh/);
    expect(r.failures.join()).toMatch(/\.claude\/agents\/x\.md/);
  });

  it("fails when the run is no longer on its branch", () => {
    const cwd = specced();
    git(cwd, "switch", "-q", "main");
    expect(runGate(opts("implement"), cwd, fakeRunner().run).failures.join()).toMatch(/Not on the run's branch/);
  });
});

describe("assess", () => {
  function built(): string {
    const cwd = repo();
    runGate(opts("prepare"), cwd, fakeRunner().run);
    commit(cwd, { "intent/ENG-1/spec.md": SPEC, "src/app.ts": "export const x = 2;\n", "test/app.test.ts": "// AC1\n" });
    return cwd;
  }

  function assessor(code: number, result: object) {
    return (args: string[], cwd: string) => {
      write(cwd, args[args.indexOf("--output") + 1]!, JSON.stringify(result));
      return { code, output: "" };
    };
  }

  it("runs the assessor from a checkout of the base, not the branch, and removes the checkout", () => {
    const cwd = built();
    const f = fakeRunner({ assess: assessor(0, { status: "rated", tier: "Medium", judgment: "not-needed", undecided: [] }) });
    expect(runGate(opts("assess"), cwd, f.run)).toMatchObject({ status: "pass", facts: { tier: "Medium" } });
    const call = f.calls.find((c) => c.some((a) => a.endsWith("assess-risk.ts")))!;
    expect(call).toContain("var/lights-out/ENG-1/base-checkout/scripts/assess-risk.ts");
    expect(call).toContain("--require-judgment");
    expect(existsSync(join(cwd, "var/lights-out/ENG-1/base-checkout"))).toBe(false);
  });

  it("asks for a judgment when files are undecided, and passes it on once written", () => {
    const cwd = built();
    const r = runGate(opts("assess"), cwd, fakeRunner({ assess: assessor(4, { status: "rated", tier: "Low", judgment: "pending", undecided: ["src/app.ts"] }) }).run);
    expect(r.status).toBe("fail");
    expect(r.facts.undecided).toEqual(["src/app.ts"]);
    write(cwd, "var/assess/lights-out-eng-1/judgment.json", "{}");
    const f = fakeRunner({ assess: assessor(0, { status: "rated", tier: "Low", judgment: "applied" }) });
    runGate(opts("assess"), cwd, f.run);
    expect(f.calls.flat()).toContain("var/assess/lights-out-eng-1/judgment.json");
  });

  it("fails when the branch can't be rated", () => {
    const cwd = built();
    const r = runGate(opts("assess"), cwd, fakeRunner({ assess: assessor(2, { status: "error", error: "rules missing" }) }).run);
    expect(r.failures.join()).toMatch(/rules missing/);
  });
});

describe("prove: the one full check, scaled by tier", () => {
  function built(): string {
    const cwd = repo();
    runGate(opts("prepare"), cwd, fakeRunner().run);
    commit(cwd, { "intent/ENG-1/spec.md": SPEC, "src/app.ts": "export const x = 2;\n", "test/app.test.ts": "// AC1\n" });
    return cwd;
  }
  const proof = (_args: string[], dir: string) => {
    write(dir, "var/pr-proof/ENG-1/evidence.json", JSON.stringify({ criteria: [{ id: "AC1", status: "proven" }], ci: CI_PASS }));
    return { code: 0, output: "" };
  };

  it("gives the proof writer a gate history that includes this prove run", () => {
    const cwd = built();
    write(cwd, "var/lights-out/ENG-1/gate-log.jsonl", [{ check: "implement", attempt: 1, precheck: false, status: "pass", failures: [] }, { check: "implement", attempt: 2, precheck: false, status: "pass", failures: [] }].map((e) => JSON.stringify(e)).join("\n") + "\n");
    let seen = "";
    const f = fakeRunner({ proof: (args, dir) => ((seen = readFileSync(join(dir, "var/lights-out/ENG-1/gates.json"), "utf8")), proof(args, dir)) });
    runGate(opts("prove", { tier: "Low" }), cwd, f.run);
    expect(JSON.parse(seen).stages).toEqual([
      { stage: "implement", attempts: 2, status: "pass", reason: "ran 2 times, passed each time" },
      { stage: "prove", attempts: 1, status: "this report" },
    ]);
  });

  it("runs only the proof writer on a Low branch", () => {
    const cwd = built();
    const f = fakeRunner({ proof });
    expect(runGate(opts("prove", { tier: "Low" }), cwd, f.run).status).toBe("pass");
    expect(f.calls.map((c) => c.find((a) => a.endsWith(".ts") || a.endsWith(".sh")))).toEqual(["scripts/pr-proof/main.ts"]);
  });

  it("fails when the CI checks the proof writer ran at the branch head fail, even with every criterion proven", () => {
    const cwd = built();
    const failing = (_args: string[], dir: string) => {
      write(dir, "var/pr-proof/ENG-1/evidence.json", JSON.stringify({ criteria: [{ id: "AC1", status: "proven" }], ci: { state: "read", status: "fail", steps: [{ step: "typecheck", status: "fail" }, { step: "test", status: "pass" }] } }));
      return { code: 0, output: "" };
    };
    expect(runGate(opts("prove", { tier: "Low" }), cwd, fakeRunner({ proof: failing }).run).failures.join()).toMatch(/CI checks at the branch head did not pass: typecheck/);
  });

  it("doesn't count a test that only fails to load without the change as proof", () => {
    const cwd = built();
    const loadOnly = (_args: string[], dir: string) => {
      write(dir, "var/pr-proof/ENG-1/evidence.json", JSON.stringify({ criteria: [{ id: "AC1", status: "load-only" }], ci: CI_PASS }));
      return { code: 0, output: "" };
    };
    const r = runGate(opts("prove", { tier: "Low" }), cwd, fakeRunner({ proof: loadOnly }).run);
    expect(r.status).toBe("fail");
    expect(r.failures.join()).toMatch(/AC1 \(load-only\).*code that exists on the base/);
  });

  it("runs every scenario and needs an exploration record on a Medium or High branch", () => {
    const cwd = built();
    const f = fakeRunner({ proof, scenario: (args) => ({ code: args.at(-1) === "black-friday" ? 1 : 0, output: "boom" }) });
    const r = runGate(opts("prove", { tier: "Medium" }), cwd, f.run);
    expect(r.facts.scenarios).toEqual({ checkout: "pass", "black-friday": "fail" });
    expect(r.failures.join("\n")).toMatch(/Scenario black-friday failed/);
    expect(r.failures.join("\n")).toMatch(/exploration record/);
    expect(f.calls.some((c) => c[0] === "bash")).toBe(false);
    write(cwd, "var/lights-out/ENG-1/exploration.md", "# record");
    expect(runGate(opts("prove", { tier: "High" }), cwd, fakeRunner({ proof }).run).status).toBe("pass");
  });
});

describe("prove: inputs", () => {
  it("passes the proof writer every input it has and fails on unproven criteria", () => {
    const cwd = repo();
    runGate(opts("prepare"), cwd, fakeRunner().run);
    commit(cwd, { "intent/ENG-1/spec.md": SPEC, "src/app.ts": "export const x = 2;\n", "test/app.test.ts": "// AC1\n" });
    write(cwd, "var/lights-out/ENG-1/risk.json", "{}");
    write(cwd, "var/lights-out/ENG-1/exploration.md", "# record");
    write(cwd, "var/checkout/app.log.jsonl", "");
    const proof = (code: number) => (_args: string[], dir: string) => {
      write(dir, "var/pr-proof/ENG-1/pr.md", "# PR");
      write(dir, "var/pr-proof/ENG-1/evidence.json", JSON.stringify({ criteria: [{ id: "AC1", status: "proven" }, { id: "AC2", status: code ? "unproven" : "record-only" }], ci: CI_PASS }));
      return { code, output: "" };
    };
    const f = fakeRunner({ proof: proof(1) });
    const r = runGate(opts("prove", { tier: "Medium" }), cwd, f.run);
    expect(r.failures.join()).toMatch(/AC2 \(unproven\)/);
    const call = f.calls.find((c) => c.some((a) => a.endsWith("pr-proof/main.ts")))!.join(" ");
    expect(call).toContain("--require-proof");
    expect(call).toContain("--risk var/lights-out/ENG-1/risk.json");
    expect(call).toContain("--gate-history var/lights-out/ENG-1/gates.json");
    expect(call).toContain("--exploration var/lights-out/ENG-1/exploration.md");
    expect(call).toContain("--scenario checkout");
    expect(call).toContain("--scenario black-friday");
    expect(runGate(opts("prove", { attempt: 2, tier: "Medium" }), cwd, fakeRunner({ proof: proof(0) }).run)).toMatchObject({ status: "pass", facts: { pr: "var/pr-proof/ENG-1/pr.md" } });
  });
});

describe("history", () => {
  it("counts attempts per stage for the PR, leaving out failed prechecks and earlier runs", () => {
    const entries = [
      { check: "prepare", attempt: 1, precheck: false, status: "pass", failures: [] },
      { check: "spec", attempt: 1, precheck: false, status: "fail", failures: ["old run"] },
      { check: "prepare", attempt: 1, precheck: false, status: "pass", failures: [] },
      { check: "implement", attempt: 1, precheck: false, status: "fail", failures: ["CI failed"] },
      { check: "implement", attempt: 2, precheck: false, status: "pass", failures: [] },
      { check: "prove", attempt: 1, precheck: true, status: "fail", failures: ["AC2"] },
      { check: "prove", attempt: 2, precheck: false, status: "pass", failures: [] },
    ] as const;
    const cwd = repo();
    write(cwd, "var/lights-out/ENG-1/gate-log.jsonl", entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
    runGate(opts("stop", { stage: "implement", problems: ["implement: the guard blocked src/lab-environment.ts, which the spec says to change"] }), cwd, fakeRunner().run);
    expect(summarise(entries.slice(2).map((e) => ({ ...e, failures: [...e.failures] })))).toEqual([
      { stage: "prepare", attempts: 1, status: "pass" },
      { stage: "implement", attempts: 2, status: "pass", reason: "passed after 1 failed attempt" },
      { stage: "prove", attempts: 1, status: "pass" },
    ]);
    const report = readFileSync(join(cwd, "var/lights-out/ENG-1/needs-human.md"), "utf8");
    expect(report).toMatch(/stopped: ENG-1, implement/);
    expect(report).toMatch(/CI failed/);
    expect(report).not.toMatch(/old run/);
    expect(report).toMatch(/Problems the agents reported\n\n- implement: the guard blocked/);
  });

  it("reports minutes since prepare started the run", () => {
    const cwd = repo();
    const t0 = Date.parse("2026-12-09T10:00:00Z");
    expect(runGate(opts("prepare"), cwd, fakeRunner().run, t0).facts.elapsedMinutes).toBe(0);
    expect(runGate(opts("spec"), cwd, fakeRunner().run, t0 + 17 * 60000).facts.elapsedMinutes).toBe(17);
  });

  it("writes gates.json in the shape the proof writer reads", () => {
    const cwd = repo();
    runGate(opts("prepare"), cwd, fakeRunner().run);
    runGate(opts("spec"), cwd, fakeRunner().run);
    const gates = JSON.parse(readFileSync(join(cwd, "var/lights-out/ENG-1/gates.json"), "utf8"));
    expect(gates.stages).toEqual([
      { stage: "prepare", attempts: 1, status: "pass" },
      { stage: "spec", attempts: 1, status: "fail", reason: expect.stringMatching(/not committed/) },
    ]);
  });
});

describe("command line", () => {
  const GATE = new URL("../scripts/lights-out/gate.ts", import.meta.url).pathname;
  const run = (cwd: string, ...args: string[]) => {
    const r = spawnSync("node", ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href, GATE, ...args], { cwd, encoding: "utf8", env: gitEnv() });
    return { code: r.status, json: JSON.parse(r.stdout.trim()) as { status: string; failures: string[] } };
  };

  it("prints one line of JSON and exits 0, 1 or 2", () => {
    const cwd = repo();
    expect(run(cwd, "prepare", "--ticket", "ENG-1")).toMatchObject({ code: 0, json: { status: "pass" } });
    expect(run(cwd, "spec", "--ticket", "ENG-1")).toMatchObject({ code: 1, json: { status: "fail" } });
    expect(run(cwd, "spec", "--ticket", "ENG 1")).toMatchObject({ code: 2, json: { status: "error" } });
  });
});
