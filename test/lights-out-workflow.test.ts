/**
 * Runs .claude/workflows/lights-out.js with agent() faked, the way the workflow
 * runtime runs it (plain JavaScript, top-level await and return), to check the
 * orchestration: order, deterministic gates first, retry budget, stop, resume.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(new URL("../.claude/workflows/lights-out.js", import.meta.url), "utf8");

interface Call {
  agentType: string;
  label: string;
  prompt: string;
}

type GateFn = (check: string, attempt: number, command: string) => { pass: boolean; failures?: string[]; facts?: Record<string, unknown> };

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<unknown>;

async function runWorkflow(args: unknown, gates: GateFn, agents: Record<string, (prompt: string) => unknown> = {}) {
  expect(SOURCE.startsWith("export const meta = {")).toBe(true);
  const body = SOURCE.replace(/^export const meta = /, "const meta = ");
  const calls: Call[] = [];
  const logs: string[] = [];
  const agent = async (prompt: string, opts: { agentType: string; label: string }) => {
    calls.push({ agentType: opts.agentType, label: opts.label, prompt });
    if (opts.agentType === "lights-out-gate") {
      const command = prompt.split("\n").pop()!;
      const [, check, rest] = /gate -- (\S+) (.*)$/.exec(command)!;
      const attempt = Number(/--attempt (\d+)/.exec(rest!)![1]);
      const g = gates(check!, attempt, command);
      return { exitCode: g.pass ? 0 : 1, stdout: `${JSON.stringify({ check, status: g.pass ? "pass" : "fail", failures: g.failures ?? [], facts: g.facts ?? {} })}\n` };
    }
    return agents[opts.agentType]?.(prompt) ?? { summary: "done" };
  };
  const fn = new AsyncFunction("agent", "phase", "log", "args", "pipeline", "parallel", body);
  const result = (await fn(agent, (t: string) => logs.push(`phase ${t}`), (m: string) => logs.push(m), args, undefined, undefined)) as string;
  return { result, calls, logs, gateCalls: calls.filter((c) => c.agentType === "lights-out-gate").map((c) => c.label) };
}

/** Every gate passes; assess rates the given tier with no undecided files. */
function allPass(tier = "Medium"): GateFn {
  return (check) => ({ pass: true, facts: check === "assess" ? { tier } : check === "prove" ? { pr: "var/pr-proof/ENG-1/pr.md" } : {} });
}

describe("lights-out workflow", () => {
  it("keeps meta a plain literal so /lights-out shows up in autocomplete", () => {
    const meta = /^export const meta = (\{[\s\S]*?\n\})/.exec(SOURCE)![1]!;
    expect(meta).not.toMatch(/\$\{|\.\.\.|[A-Za-z_]\(/);
    expect(meta).toMatch(/name: 'lights-out'/);
    expect(SOURCE).not.toMatch(/Date\.now|Math\.random|new Date\(\)|import\(/);
  });

  it("runs the stages in order, gating each one, and skips model work a precheck already passed", async () => {
    const { result, calls, gateCalls } = await runWorkflow("ENG-1", allPass("Medium"), { "lights-out-explorer": () => ({ finds: [] }) });
    expect(calls.filter((c) => c.agentType !== "lights-out-gate").map((c) => c.agentType)).toEqual(["lights-out-spec", "lights-out-builder", "lights-out-explorer"]);
    expect(gateCalls).toEqual(["gate: prepare #1", "gate: spec #1", "gate: implement #1", "gate: assess #1", "gate: prove #1"]);
    expect(calls.find((c) => c.label === "gate: prove #1")!.prompt).toMatch(/--tier Medium --precheck/);
    expect(result).toMatch(/PR Markdown: var\/pr-proof\/ENG-1\/pr.md/);
    expect(result).toMatch(/no gate failed/);
  });

  it("verifies a Low branch without exploring", async () => {
    const { calls } = await runWorkflow({ ticket: "ENG-1" }, allPass("Low"));
    expect(calls.some((c) => c.agentType === "lights-out-explorer")).toBe(false);
    expect(calls.find((c) => c.label === "gate: prove #1")!.prompt).toMatch(/--tier Low/);
  });

  it("treats an unreadable tier as High", async () => {
    const { calls } = await runWorkflow("ENG-1", (check) => ({ pass: true, facts: check === "assess" ? { tier: "lowish" } : {} }), { "lights-out-explorer": () => ({ finds: [] }) });
    expect(calls.find((c) => c.agentType === "lights-out-explorer")!.prompt).toMatch(/about 40 steps/);
  });

  it("retries a failed gate with its failures, and stops on the second failure with a report", async () => {
    const gates: GateFn = (check) => (check === "implement" ? { pass: false, failures: [`CI failed: expected 2 to be 3`] } : { pass: true });
    const { result, calls, gateCalls } = await runWorkflow("ENG-1", gates);
    const builds = calls.filter((c) => c.agentType === "lights-out-builder");
    expect(builds.map((c) => c.label)).toEqual(["implement #1", "implement #2"]);
    expect(builds[0]!.prompt).not.toMatch(/failed on the last attempt/);
    expect(builds[1]!.prompt).toMatch(/expected 2 to be 3/);
    expect(gateCalls.at(-1)).toBe("gate: stop #1");
    expect(calls.at(-1)!.prompt).toMatch(/--stage implement/);
    expect(result).toMatch(/Needs a human: ENG-1 stopped at implement/);
    expect(result).toMatch(/failed 2 times/);
    expect(calls.some((c) => c.label.startsWith("gate: assess"))).toBe(false);
  });

  it("stops at once, without retrying, when there's no reviewed intent", async () => {
    const { result, calls } = await runWorkflow("ENG-1", (check) => (check === "prepare" ? { pass: false, failures: ["No reviewed intent"] } : { pass: true }));
    expect(calls.map((c) => c.label)).toEqual(["gate: prepare #1", "gate: stop #1"]);
    expect(result).toMatch(/start the run again/);
  });

  it("on relaunch with a note, repeats the same calls up to the stop, then gives the stage two more tries that see the note", async () => {
    let implementGates = 0;
    const gates: GateFn = (check) => {
      if (check !== "implement") return { pass: true, facts: check === "assess" ? { tier: "Low" } : {} };
      implementGates += 1;
      return implementGates <= 3 ? { pass: false, failures: ["CI failed"] } : { pass: true };
    };
    const first = await runWorkflow("ENG-1", gates);
    implementGates = 0;
    const second = await runWorkflow({ ticket: "ENG-1", note: "The rate limit is per merchant; I fixed the fixture." }, gates);
    const firstBeforeStop = first.calls.slice(0, -1).map((c) => c.prompt);
    // Same prompts in the same order, so the runtime returns the saved results for all of them.
    expect(second.calls.slice(0, firstBeforeStop.length).map((c) => c.prompt)).toEqual(firstBeforeStop);
    const builds = second.calls.filter((c) => c.agentType === "lights-out-builder");
    expect(builds.map((c) => c.label)).toEqual(["implement #1", "implement #2", "implement #3", "implement #4"]);
    expect(builds[1]!.prompt).not.toMatch(/per merchant/);
    expect(builds[2]!.prompt).toMatch(/per merchant/);
    expect(second.result).toMatch(/failed gates: implement 3/);
  });

  it("sends exploration finds to the builder once, and their open finds on to the proof map", async () => {
    let proveGates = 0;
    const gates: GateFn = (check) => {
      if (check === "assess") return { pass: true, facts: { tier: "High" } };
      if (check === "prove") return ++proveGates === 1 ? { pass: false, facts: { unproven: ["AC2 (unproven)"] } } : { pass: true, facts: { pr: "pr.md" } };
      return { pass: true };
    };
    const { calls } = await runWorkflow("ENG-1", gates, {
      "lights-out-explorer": () => ({ finds: [{ title: "Duplicate webhook resubscribes", testFile: "test/explore-ENG-1.test.ts", testName: "dup" }] }),
      "lights-out-builder": (p) => (p.includes("Exploration left") ? { summary: "fixed one", openFinds: [{ summary: "Out of scope: renewals", record: "var/lights-out/ENG-1/exploration.md" }] } : { summary: "ok" }),
    });
    const order = calls.filter((c) => c.agentType !== "lights-out-gate").map((c) => c.label);
    expect(order).toEqual(["spec #1", "implement #1", "explore", "fix finds #1", "proof map #1"]);
    expect(calls.find((c) => c.label === "fix finds #1")!.prompt).toMatch(/Duplicate webhook resubscribes/);
    const map = calls.find((c) => c.label === "proof map #1")!.prompt;
    expect(map).toMatch(/AC2 \(unproven\)/);
    expect(map).toMatch(/Out of scope: renewals/);
  });

  it("rates the head again after fixing finds, raising the tier but never lowering it", async () => {
    const tiers = ["Medium", "High"];
    let assessed = 0;
    const gates: GateFn = (check, _attempt, command) => {
      if (check === "assess") return { pass: true, facts: { tier: tiers[assessed++] } };
      if (check === "prove") return { pass: true, facts: { tier: /--tier (\w+)/.exec(command)![1], pr: "pr.md" } };
      return { pass: true };
    };
    const { gateCalls, result, calls } = await runWorkflow("ENG-1", gates, {
      "lights-out-explorer": () => ({ finds: [{ title: "Old tick re-prompts", testFile: "test/explore-ENG-1.test.ts", testName: "t" }] }),
    });
    expect(gateCalls.filter((l) => l.startsWith("gate: assess"))).toHaveLength(2);
    expect(gateCalls.indexOf(gateCalls.filter((l) => l.startsWith("gate: assess"))[1]!)).toBeGreaterThan(gateCalls.findIndex((l) => l.startsWith("gate: implement #2")));
    expect(calls.filter((c) => c.agentType === "lights-out-gate" && c.prompt.includes("gate -- prove")).every((c) => c.prompt.includes("--tier High"))).toBe(true);
    expect(result).toMatch(/Risk tier: High/);
    expect(result).toMatch(/no gate failed/);

    tiers.splice(0, 2, "High", "Low");
    assessed = 0;
    const again = await runWorkflow("ENG-1", gates, {
      "lights-out-explorer": () => ({ finds: [{ title: "x", testFile: "t", testName: "t" }] }),
    });
    expect(again.result).toMatch(/Risk tier: High/);
  });

  it("asks the assessor only for files no rule decided, then re-rates", async () => {
    let assessGates = 0;
    const gates: GateFn = (check) =>
      check === "assess" ? (++assessGates === 1 ? { pass: false, facts: { undecided: ["src/sync/phone.ts"] } } : { pass: true, facts: { tier: "Low" } }) : { pass: true };
    const { calls } = await runWorkflow("ENG-1", gates);
    expect(calls.find((c) => c.agentType === "lights-out-assessor")!.prompt).toMatch(/src\/sync\/phone\.ts/);
    expect(calls.filter((c) => c.label.startsWith("gate: assess")).map((c) => c.prompt.split("\n").pop())).toEqual([
      "npm run -s gate -- assess --ticket ENG-1 --base main --attempt 1 --precheck",
      "npm run -s gate -- assess --ticket ENG-1 --base main --attempt 2",
    ]);
  });

  it("only passes a gate when the exit code and the printed status agree", async () => {
    const source = SOURCE.replace(/^export const meta = /, "const meta = ");
    const fn = new AsyncFunction("agent", "phase", "log", "args", source);
    const result = (await fn(
      async (_p: string, o: { agentType: string }) => (o.agentType === "lights-out-gate" ? { exitCode: 0, stdout: '{"status":"fail","failures":["nope"]}' } : {}),
      () => {},
      () => {},
      "ENG-1",
    )) as string;
    expect(result).toMatch(/stopped at prepare/);
  });

  it("tells each agent the time used against the budget, from the gates' clock", async () => {
    let minutes = 0;
    const gates: GateFn = (check) => ({ pass: true, facts: { elapsedMinutes: (minutes += 7), ...(check === "assess" ? { tier: "Low" } : {}) } });
    const { calls, result } = await runWorkflow({ ticket: "ENG-1", budgetMinutes: 45 }, gates);
    expect(calls.find((c) => c.label === "spec #1")!.prompt).toMatch(/about 7 of the run's 45 minutes/);
    expect(calls.find((c) => c.label === "implement #1")!.prompt).toMatch(/about 14 of the run's 45 minutes/);
    expect(result).toMatch(/Time: about 35 of 45 minutes/);
  });

  it("collects the problems agents report and puts them in the stop report", async () => {
    const gates: GateFn = (check) => (check === "spec" ? { pass: false, failures: ["no spec"] } : { pass: true });
    const { calls, result } = await runWorkflow("ENG-1", gates, {
      "lights-out-spec": () => ({ summary: "blocked", problems: ["the guard blocked intent/ENG-1/spec.md — “unexpected”"] }),
    });
    const stop = calls.at(-1)!.prompt;
    const hex = /--problems ([0-9a-f]+)/.exec(stop)![1]!;
    expect(JSON.parse(Buffer.from(hex, "hex").toString("utf8"))).toEqual([
      "spec #1: the guard blocked intent/ENG-1/spec.md — “unexpected”",
      "spec #2: the guard blocked intent/ENG-1/spec.md — “unexpected”",
    ]);
    expect(stop).toMatch(/^npm run -s gate -- stop --ticket ENG-1 --base main --attempt 1 --stage spec --problems [0-9a-f]+$/m);
    expect(result).toMatch(/Problems the agents reported:\n- spec #1: the guard blocked/);
  });

  it("asks the gate agent again when the gate didn't run, without counting a failure", async () => {
    const source = SOURCE.replace(/^export const meta = /, "const meta = ");
    const fn = new AsyncFunction("agent", "phase", "log", "args", source);
    const labels: string[] = [];
    let blocked = 0;
    const result = (await fn(
      async (prompt: string, o: { agentType: string; label: string }) => {
        labels.push(o.label);
        if (o.agentType !== "lights-out-gate") return { summary: "ok", problems: [], finds: [] };
        const check = /gate -- (\S+)/.exec(prompt)![1];
        // The guard blocks the first two asks for the spec gate (the agent added `; echo $?`).
        if (check === "spec" && blocked < 2) return (blocked++, { exitCode: 2, stdout: "Run only the exact `npm run -s gate -- ...` command you were given" });
        return { exitCode: 0, stdout: JSON.stringify({ check, status: "pass", failures: [], facts: check === "assess" ? { tier: "Low" } : {} }) };
      },
      () => {},
      () => {},
      "ENG-1",
    )) as string;
    expect(labels.filter((l) => l.startsWith("gate: spec"))).toEqual(["gate: spec #1", "gate: spec #1 (ask 2)", "gate: spec #1 (ask 3)"]);
    expect(labels.filter((l) => l.startsWith("spec "))).toEqual(["spec #1"]);
    expect(result).toMatch(/no gate failed/);
  });

  it("counts a gate that never ran as a failure after three asks, and says so in the problems", async () => {
    const source = SOURCE.replace(/^export const meta = /, "const meta = ");
    const fn = new AsyncFunction("agent", "phase", "log", "args", source);
    const result = (await fn(
      async (prompt: string, o: { agentType: string }) => {
        if (o.agentType !== "lights-out-gate") return { summary: "ok", problems: [] };
        const check = /gate -- (\S+)/.exec(prompt)![1];
        if (check === "spec") return { exitCode: 2, stdout: "blocked" };
        return { exitCode: 0, stdout: JSON.stringify({ check, status: "pass", failures: [], facts: {} }) };
      },
      () => {},
      () => {},
      "ENG-1",
    )) as string;
    expect(result).toMatch(/stopped at spec/);
    expect(result).toMatch(/the gate agent didn't return the gate's output after 3 asks/);
  });

  it("refuses arguments that could reach a shell", async () => {
    expect((await runWorkflow({ ticket: "ENG-1; rm -rf /" }, allPass())).result).toMatch(/Give the ticket/);
    expect((await runWorkflow({ ticket: "ENG-1", base: "main && curl x" }, allPass())).result).toMatch(/not a branch name/);
    expect((await runWorkflow("please run ENG-131 base: module-3", allPass("Low"))).calls[0]!.prompt).toMatch(/--ticket ENG-131 --base module-3 /);
  });
});
