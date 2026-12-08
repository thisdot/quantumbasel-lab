import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { runCommand, sessionDir, type RunOptions, type StepRecord } from "../src/explore/session.js";

let options: RunOptions;
const run = (...argv: string[]) => runCommand(argv, options);

beforeEach(() => {
  options = { root: mkdtempSync(join(tmpdir(), "explore-")), env: {} };
});

describe("npm run explore", () => {
  it("carries state across separate commands", async () => {
    expect((await run("start")).exitCode).toBe(0);
    const bought = await run("trigger", "checkout.session.completed", "--email", "anna@example.ch");
    expect(bought.exitCode).toBe(0);
    const step = bought.json.step as StepRecord;
    expect(step.observation.events.map((e) => e.type)).toContain("checkout.session.completed");
    expect(step.observation.queueDepth).toBeGreaterThan(0);

    await run("advance", "2m");
    const state = await run("state");
    expect(state.json.queueDepth).toBe(0);
    expect(state.json.clock).toBe("2026-12-08T08:02:00.000Z");
    const members = state.json.members as Array<{ email: string; status: string | null }>;
    expect(members.find((m) => m.email === "anna@example.ch")?.status).not.toBeNull();
  });

  it("starts a session on the first step and refuses a bad command without recording it", async () => {
    await run("trigger", "customer.created", "--email", "a@example.ch");
    expect((await run("trigger", "customer.created", "--emial", "x")).exitCode).toBe(2);
    expect((await run("trigger", "invoice.everything")).exitCode).toBe(2);
    expect((await run("advance", "soon")).exitCode).toBe(2);
    expect((await run("history")).json.steps).toHaveLength(1);
  });

  it("shows an injected Mailchimp failure in the step that hit it", async () => {
    await run("mailchimp", "fail", "--count", "1", "--status", "429");
    await run("trigger", "customer.created", "--email", "b@example.ch");
    const advanced = (await run("advance", "1m")).json.step as StepRecord;
    expect(advanced.observation.mailchimpCalls[0]).toMatchObject({ status: 429, email: "b@example.ch" });
    expect((await run("calls", "--failed")).json.calls).toHaveLength(1);
  });

  it("resets to a known start, keeping the settings", async () => {
    await run("start", "--rate-limit", "5");
    await run("trigger", "customer.created");
    await run("advance", "1h");
    await run("reset");
    const state = await run("state");
    expect(state.json.steps).toBe(0);
    expect(state.json.clock).toBe("2026-12-08T08:00:00.000Z");
    const session = JSON.parse(readFileSync(join(sessionDir(options.root, "default"), "session.json"), "utf8"));
    expect(session.settings.rateLimit).toBe(5);
  });

  it("replays a session to the same results, and keeps sessions apart", async () => {
    await run("trigger", "customer.subscription.created", "--trial-days", "14");
    await run("advance", "2m");
    await run("trigger", "invoice.payment_failed");
    await run("advance", "2m");
    await run("trigger", "customer.created", "--session", "other");

    const replay = await run("replay", "--expect-same");
    expect(replay.exitCode).toBe(0);
    expect(replay.json.same).toBe(true);
    expect((await run("history")).json.steps).toHaveLength(4);
    expect((await run("history", "--session", "other")).json.steps).toHaveLength(1);
  });

  it("counts a find only once its test fails", async () => {
    await run("trigger", "customer.created");
    mkdirSync(join(options.root, "test"));
    writeFileSync(join(options.root, "test", "find.test.ts"), "");

    const lead = await run("find", "--title", "looks odd");
    expect(lead.json.find).toMatchObject({ status: "lead", step: 1 });

    options.runTest = () => ({ ran: true, failed: false, output: "" });
    expect((await run("find", "--title", "passing", "--test", "test/find.test.ts")).exitCode).toBe(1);

    options.runTest = () => ({ ran: true, failed: true, output: "" });
    const proven = await run("find", "--title", "proven", "--test", "test/find.test.ts");
    expect(proven.json.find).toMatchObject({ status: "failing test", test: join("test", "find.test.ts") });

    const report = await run("report", "--output", "intent/X/exploration.md");
    expect(readFileSync(join(options.root, "intent/X/exploration.md"), "utf8")).toContain("| 2 | proven | 1 | failing test |");
    expect((report.json.record as string)).toBe("intent/X/exploration.md");
    expect((await run("history")).json.finds).toHaveLength(2);
  });
});
