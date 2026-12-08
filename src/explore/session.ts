/**
 * Exploration sessions. A session is the list of steps taken so far, saved in
 * var/explore/<session>/session.json. Every command rebuilds the lab by
 * replaying those steps from the same start (the lab is deterministic), then
 * does its own work. So state carries across separate commands, a session
 * resets to a known start, and any session can be replayed later to show a
 * find again, or to show it's fixed.
 */
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createLabEnvironment, type LabEnvironment } from "../lab-environment.js";
import { Flags, UsageError, parseArgs } from "./args.js";
import { formatObservation, helpText, renderRecord, shellJoin } from "./format.js";
import { audienceMerchant, merchant } from "./merchants.js";
import { callView, cursor, describeChanges, differences, emailsByHash, emailsInEvent, knownPeople, memberView, observe, type Observation } from "./observe.js";
import { STEP_COMMANDS, newStepContext, runStep, type StepContext } from "./steps.js";

export const DEFAULT_START = "2026-12-08T08:00:00.000Z";

export interface StepRecord {
  n: number;
  command: string[];
  summary?: string;
  result?: Record<string, unknown>;
  /** Set when the step threw: the app or a stand-in raised an error. */
  error?: string;
  observation: Observation;
}

export interface Find {
  n: number;
  title: string;
  /** The step where it showed. */
  step: number;
  /** "lead" until a failing test proves it. */
  status: "lead" | "failing test";
  test?: string;
  testName?: string;
}

export interface SessionFile {
  version: 1;
  name: string;
  settings: {
    /** Mailchimp requests per minute before 429s; unlimited when unset. */
    rateLimit?: number;
    start: string;
  };
  steps: StepRecord[];
  notes: Array<{ afterStep: number; text: string }>;
  finds: Find[];
}

export interface CommandResult {
  exitCode: number;
  /** True when the command asked for JSON (--json). */
  asJson: boolean;
  /** Printed with --json. */
  json: Record<string, unknown>;
  /** Printed otherwise. */
  text: string;
}

export interface RunOptions {
  /** The repo root. Sessions live in <root>/var/explore/. */
  root: string;
  /** Runs one test file and says whether it failed. Injected by tests. */
  runTest?: (root: string, file: string, name?: string) => TestRun;
  env?: NodeJS.ProcessEnv;
}

export interface TestRun {
  failed: boolean;
  /** True when vitest found and ran at least one test. */
  ran: boolean;
  output: string;
}

const COMMAND_FLAGS: Record<string, string[]> = {
  start: ["rate-limit", "start-time"],
  reset: [],
  state: [],
  member: ["email", "merchant"],
  events: ["last", "type"],
  calls: ["last", "failed"],
  logs: ["last", "level", "message"],
  alerts: [],
  emails: [],
  history: [],
  note: [],
  find: ["title", "test", "test-name", "step"],
  report: ["output"],
  replay: ["expect-same"],
  help: [],
};

export function sessionDir(root: string, name: string): string {
  return join(root, "var", "explore", name);
}

function sessionName(flags: Flags, env: NodeJS.ProcessEnv): string {
  const name = flags.string("session") || env.EXPLORE_SESSION || "default";
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) {
    throw new UsageError(`Session names use letters, digits, - and _ (got "${name}").`);
  }
  return name;
}

function newSession(name: string, settings: SessionFile["settings"]): SessionFile {
  return { version: 1, name, settings, steps: [], notes: [], finds: [] };
}

function load(dir: string): SessionFile | undefined {
  const file = join(dir, "session.json");
  if (!existsSync(file)) return undefined;
  const session = JSON.parse(readFileSync(file, "utf8")) as SessionFile;
  if (session.version !== 1) throw new UsageError(`${file} is from another version of the explore tool. Start a new session.`);
  return session;
}

function save(dir: string, session: SessionFile, root: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "session.json"), JSON.stringify(session, null, 2) + "\n");
  writeFileSync(join(dir, "record.md"), renderRecord(session, relative(root, dir), gitCommit(root)));
}

function gitCommit(root: string): string | undefined {
  const out = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" });
  if (out.status !== 0) return undefined;
  const dirty = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: root, encoding: "utf8" });
  return out.stdout.trim() + (dirty.stdout.trim() ? " (with uncommitted changes)" : "");
}

export interface Rebuilt {
  env: LabEnvironment;
  ctx: StepContext;
  /** Steps whose results differ from what was recorded when they ran. */
  changed: Array<{ step: number; parts: string[]; details: string[] }>;
}

/** Starts a fresh lab and replays every recorded step into it. */
export async function rebuild(dir: string, session: SessionFile): Promise<Rebuilt> {
  for (const file of ["app.log.jsonl", "mailchimp.calls.jsonl", "alerts.jsonl"]) rmSync(join(dir, file), { force: true });
  const env = createLabEnvironment({
    start: new Date(session.settings.start),
    logFile: join(dir, "app.log.jsonl"),
    alertsFile: join(dir, "alerts.jsonl"),
    mailchimp: {
      recordTo: join(dir, "mailchimp.calls.jsonl"),
      ...(session.settings.rateLimit !== undefined ? { requestsPerMinute: session.settings.rateLimit } : {}),
    },
  });
  const ctx = newStepContext(env);
  const changed: Rebuilt["changed"] = [];
  for (const recorded of session.steps) {
    const now = await perform(ctx, recorded.n, recorded.command);
    const parts = differences(recorded.observation, now.observation);
    const details = describeChanges(recorded.observation, now.observation, parts);
    if ((recorded.error ?? "") !== (now.error ?? "")) {
      parts.unshift("error");
      details.unshift(`error: ${recorded.error ?? "none"} -> ${now.error ?? "none"}`);
    }
    if (parts.length) changed.push({ step: recorded.n, parts, details });
  }
  return { env, ctx, changed };
}

async function perform(ctx: StepContext, n: number, command: string[]): Promise<StepRecord> {
  ctx.step = n;
  const before = cursor(ctx.env);
  try {
    const outcome = await runStep(ctx, command);
    return {
      n,
      command,
      summary: outcome.summary,
      ...(outcome.result ? { result: outcome.result } : {}),
      observation: observe(ctx.env, before, outcome.named),
    };
  } catch (error) {
    if (error instanceof UsageError && before.events === cursor(ctx.env).events && before.calls === cursor(ctx.env).calls) {
      // Nothing happened yet; let the caller report it as a usage error.
      throw error;
    }
    return { n, command, error: String(error), observation: observe(ctx.env, before) };
  }
}

function defaultTestRunner(root: string, file: string, name?: string): TestRun {
  const out = spawnSync("npx", ["vitest", "run", file, ...(name ? ["-t", name] : [])], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" },
  });
  // eslint-disable-next-line no-control-regex
  const output = `${out.stdout ?? ""}${out.stderr ?? ""}`.replace(/\x1b\[[0-9;]*m/g, "");
  return {
    failed: out.status !== 0 && /Tests\s+.*\d+ failed/.test(output),
    ran: /Tests\s+.*\d+ (passed|failed)/.test(output),
    output,
  };
}

function lastN<T>(items: ReadonlyArray<T>, flags: Flags, fallback: number): T[] {
  const n = flags.integer("last", 1) ?? fallback;
  return items.slice(-n);
}

type Result = Omit<CommandResult, "asJson">;

/** Runs one command line. Never throws for a bad command: the exit code says what happened. */
export async function runCommand(argv: readonly string[], options: RunOptions): Promise<CommandResult> {
  let asJson = false;
  try {
    asJson = new Flags(parseArgs(argv)).switch("json");
  } catch {
    asJson = argv.includes("--json");
  }
  return { ...(await runParsed(argv, options)), asJson };
}

async function runParsed(argv: readonly string[], options: RunOptions): Promise<Result> {
  const processEnv = options.env ?? process.env;
  try {
    const parsed = parseArgs(argv);
    const flags = new Flags(parsed);
    const [command, ...args] = parsed.positionals;
    if (!command || command === "help" || flags.switch("help")) {
      return { exitCode: command || flags.switch("help") ? 0 : 2, json: { ok: true, help: helpText() }, text: helpText() };
    }
    const name = sessionName(flags, processEnv);
    const dir = sessionDir(options.root, name);
    const release = lock(dir, name);
    try {
      return await runSessionCommand(command, args, argv, parsed, flags, name, dir, options);
    } finally {
      release();
    }
  } catch (error) {
    if (error instanceof UsageError) {
      return { exitCode: 2, json: { ok: false, error: error.message }, text: `${error.message}` };
    }
    throw error;
  }
}

/**
 * One command at a time per session: each rebuilds the lab and rewrites its
 * files, so parallel commands would lose steps. A lock left by a process that
 * died is taken over.
 */
function lock(dir: string, name: string): () => void {
  const file = `${dir}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, "wx");
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const pid = Number(readFileSync(file, "utf8"));
      if (pid && pid !== process.pid && isAlive(pid)) break;
      rmSync(file, { force: true });
    }
  }
  throw new UsageError(`Another command is running on session "${name}". Run steps one at a time, or use another --session.`);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function runSessionCommand(
  command: string,
  args: string[],
  argv: readonly string[],
  parsed: ReturnType<typeof parseArgs>,
  flags: Flags,
  name: string,
  dir: string,
  options: RunOptions,
): Promise<Result> {
  {
    if (STEP_COMMANDS.has(command)) {
      const existing = load(dir);
      const session = existing ?? newSession(name, { start: DEFAULT_START });
      const { ctx } = await rebuild(dir, session);
      const record = await perform(ctx, session.steps.length + 1, [...argv].filter((w, i, all) => !isSessionFlag(all, i)));
      session.steps.push(record);
      save(dir, session, options.root);
      const started = existing ? "" : `Started session "${name}" (Mailchimp has no rate limit; "start --rate-limit 60" sets one).\n`;
      return {
        exitCode: record.error ? 1 : 0,
        json: { ok: !record.error, session: name, step: record },
        text: started + formatStep(record),
      };
    }

    const allowed = COMMAND_FLAGS[command];
    if (!allowed) throw new UsageError(`Unknown command "${command}". Run "npm run explore help".`);
    const unknown = [...parsed.flags.keys()].filter((f) => f !== "session" && f !== "json" && f !== "help" && !allowed.includes(f));
    if (unknown.length) throw new UsageError(`${command} doesn't take ${unknown.map((f) => `--${f}`).join(", ")}.`);
    if (command !== "note" && args.length) throw new UsageError(`Unexpected "${args.join(" ")}". Quote values that contain spaces.`);

    if (command === "start" || command === "reset") {
      const previous = load(dir);
      const rateLimit = command === "reset" ? previous?.settings.rateLimit : flags.integer("rate-limit", 1);
      const start = command === "reset" ? (previous?.settings.start ?? DEFAULT_START) : (flags.string("start-time") ?? DEFAULT_START);
      const startMs = Date.parse(start);
      if (Number.isNaN(startMs) || startMs < Date.parse("2000-01-01T00:00:00Z") || startMs > Date.parse("2100-01-01T00:00:00Z")) {
        throw new UsageError(`--start-time must be an ISO date and time between 2000 and 2100, got "${start}".`);
      }
      const session = newSession(name, { start: new Date(start).toISOString(), ...(rateLimit !== undefined ? { rateLimit } : {}) });
      rmSync(dir, { recursive: true, force: true });
      await rebuild(dir, session);
      save(dir, session, options.root);
      const text = `${command === "reset" ? "Reset" : "Started"} session "${name}" at ${session.settings.start}, Mailchimp ${
        rateLimit !== undefined ? `limited to ${rateLimit} requests a minute` : "unlimited"
      }. Records go to ${relative(options.root, dir)}/.`;
      return { exitCode: 0, json: { ok: true, session: name, settings: session.settings, dir: relative(options.root, dir) }, text };
    }

    const session = load(dir);
    if (!session) throw new UsageError(`No session "${name}" yet. Run "npm run explore -- start" or take a step.`);

    switch (command) {
      case "history":
        return {
          exitCode: 0,
          json: { ok: true, session: name, steps: session.steps.map(({ observation: _o, ...rest }) => rest), notes: session.notes, finds: session.finds },
          text: session.steps.length
            ? session.steps.map((s) => `${String(s.n).padStart(3)}  ${shellJoin(s.command)}\n     ${s.error ? `ERROR ${s.error}` : s.summary}`).join("\n")
            : "No steps yet.",
        };
      case "note": {
        const text = args.join(" ").trim();
        if (!text) throw new UsageError('note needs text: npm run explore -- note "what you saw"');
        session.notes.push({ afterStep: session.steps.length, text });
        save(dir, session, options.root);
        return { exitCode: 0, json: { ok: true, session: name, note: text }, text: `Noted after step ${session.steps.length}.` };
      }
      case "find":
        return recordFind(session, dir, flags, options);
      case "report": {
        save(dir, session, options.root);
        const output = flags.string("output");
        const source = join(dir, "record.md");
        if (output) {
          const target = resolve(options.root, output);
          const inside = relative(options.root, target);
          if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new UsageError(`--output must be a file inside the repo, got "${output}".`);
          if (!target.endsWith(".md")) throw new UsageError(`--output must name a .md file, got "${output}".`);
          if (existsSync(target) && statSync(target).isDirectory()) throw new UsageError(`--output is a folder: ${output}. Name a file.`);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, readFileSync(source, "utf8"));
        }
        const where = output ?? relative(options.root, source);
        return { exitCode: 0, json: { ok: true, session: name, record: where }, text: readFileSync(source, "utf8") + `\n(Written to ${where})` };
      }
      case "replay": {
        const { changed } = await rebuild(dir, session);
        const same = changed.length === 0;
        const text = same
          ? `Replayed ${session.steps.length} steps: every step gave the same result as when it was recorded.`
          : `Replayed ${session.steps.length} steps against the current code. Different from the recording:\n` +
            changed
              .map((c) => [`  step ${c.step} (${shellJoin(session.steps[c.step - 1]!.command)}): ${c.parts.join(", ")}`, ...c.details.map((d) => `    ${d}`)].join("\n"))
              .join("\n");
        return { exitCode: same || !flags.switch("expect-same") ? 0 : 1, json: { ok: true, session: name, same, changed }, text };
      }
    }

    // Everything else inspects the lab as it is after the last step.
    const { env, ctx } = await rebuild(dir, session);
    return inspect(command, env, ctx, session, flags);
  }
}

function isSessionFlag(all: readonly string[], i: number): boolean {
  const word = all[i]!;
  if (word === "--json" || word.startsWith("--session=")) return true;
  if (word === "--session") return true;
  return i > 0 && all[i - 1] === "--session";
}

function recordFind(session: SessionFile, dir: string, flags: Flags, options: RunOptions): Result {
  const title = flags.required("title", "what is wrong, in one line");
  const step = flags.integer("step", 1) ?? session.steps.length;
  if (step < 1 || step > session.steps.length) throw new UsageError(`--step must be between 1 and ${session.steps.length}.`);
  const test = flags.string("test");
  const testName = flags.string("test-name");
  if (testName && !test) throw new UsageError("--test-name needs --test.");
  const find: Find = { n: session.finds.length + 1, title, step, status: "lead" };
  let note = "Recorded as a lead. It counts once a test fails because of it: add --test <file>.";
  if (test) {
    const file = resolve(options.root, test);
    if (!existsSync(file)) throw new UsageError(`No test file at ${test}.`);
    const run = (options.runTest ?? defaultTestRunner)(options.root, relative(options.root, file), testName);
    if (!run.ran) {
      return { exitCode: 1, json: { ok: false, error: "no tests ran", output: run.output.slice(-2000) }, text: `vitest ran no tests in ${test}${testName ? ` matching "${testName}"` : ""}. Nothing recorded.\n${run.output.slice(-2000)}` };
    }
    if (!run.failed) {
      return {
        exitCode: 1,
        json: { ok: false, error: "test passes", output: run.output.slice(-2000) },
        text: `${test} passes, so it doesn't show the bug yet. Nothing recorded. Make the test fail on the current code first.`,
      };
    }
    find.status = "failing test";
    find.test = relative(options.root, file);
    if (testName) find.testName = testName;
    note = `Recorded: ${find.test} fails on the current code.`;
  }
  session.finds.push(find);
  save(dir, session, options.root);
  return { exitCode: 0, json: { ok: true, session: session.name, find }, text: `Find ${find.n}: ${title} (step ${step}). ${note}` };
}

function inspect(command: string, env: LabEnvironment, ctx: StepContext, session: SessionFile, flags: Flags): Result {
  const named = session.steps.flatMap((s) => {
    const email = s.command[s.command.indexOf("--email") + 1];
    if (s.command[0] !== "mailchimp" || !s.command.includes("--email") || !email) return [];
    const i = s.command.indexOf("--merchant");
    return [{ account: merchant(i === -1 ? undefined : s.command[i + 1]).connection.stripeAccount, email }];
  });
  const hashes = emailsByHash(env, named);
  const base = { ok: true, session: session.name, clock: new Date(env.clock.now()).toISOString() };

  switch (command) {
    case "state": {
      const calls = env.mailchimp.calls();
      const logs = env.app.logger.entries();
      const members = knownPeople(env, named).map(({ account, email }) => memberView(env, account, email)).filter((m) => m !== undefined);
      const state = {
        steps: session.steps.length,
        queueDepth: env.app.queue.size(),
        oldestQueuedAt: env.app.queue.peekAll()[0] ? new Date(env.app.queue.peekAll()[0]!.enqueuedAt).toISOString() : null,
        webhooksHeld: ctx.webhooksHeld,
        mailchimpOutage: ctx.mailchimpOutage,
        totals: {
          stripeEvents: env.stripe.deliveredEvents().length,
          mailchimpCalls: calls.length,
          failedMailchimpCalls: calls.filter((c) => c.status >= 400).length,
          warnings: logs.filter((l) => l.level === "warn" || l.level === "error").length,
          alerts: env.app.alerts.fired().length,
          emailsSent: env.mailchimp.sentEmails().length,
        },
        metrics: env.app.metrics.snapshot(),
        members,
      };
      const text = [
        `Clock ${base.clock}, ${state.steps} steps`,
        `Queue: ${state.queueDepth} waiting${state.oldestQueuedAt ? ` (oldest queued ${state.oldestQueuedAt})` : ""}`,
        `Stripe: ${state.totals.stripeEvents} events sent${ctx.webhooksHeld ? ", webhooks HELD" : ""}`,
        `Mailchimp: ${state.totals.mailchimpCalls} requests, ${state.totals.failedMailchimpCalls} failed${ctx.mailchimpOutage ? ", OUTAGE on" : ""}; ${state.totals.emailsSent} emails sent`,
        `App: ${state.totals.warnings} warnings or errors logged, ${state.totals.alerts} alerts`,
        `Metrics: ${Object.entries(state.metrics).map(([k, v]) => `${k}=${v}`).join(" ") || "none"}`,
        "Members:",
        ...(members.length ? members.map((m) => `  ${formatMember(m)}`) : ["  none known yet"]),
      ].join("\n");
      return { exitCode: 0, json: { ...base, ...state }, text };
    }
    case "member": {
      const email = flags.required("email", "the member's email").toLowerCase();
      const who = audienceMerchant(flags.string("merchant"));
      const view = memberView(env, who.connection.stripeAccount, email)!;
      const calls = env.mailchimp.calls().map((c) => callView(c, hashes)).filter((c) => c.email?.toLowerCase() === email);
      const events = env.stripe
        .deliveredEvents()
        .filter((e) => e.account === who.connection.stripeAccount && emailsInEvent(e).some((x) => x.toLowerCase() === email))
        .map((e) => ({ id: e.id, type: e.type }));
      return {
        exitCode: 0,
        json: { ...base, member: view, events, mailchimpCalls: calls },
        text: [formatMember(view), `Stripe events: ${events.map((e) => `${e.id} ${e.type}`).join(", ") || "none"}`, "Mailchimp requests:", ...(calls.length ? calls.map((c) => `  ${formatCall(c)}`) : ["  none"])].join("\n"),
      };
    }
    case "events": {
      const type = flags.string("type");
      const events = lastN(
        env.stripe.deliveredEvents().filter((e) => !type || e.type === type || e.type.startsWith(`${type}.`)),
        flags,
        50,
      ).map((e) => ({ id: e.id, type: e.type, account: e.account, livemode: e.livemode, created: new Date(e.created * 1000).toISOString(), object: (e.data.object as { id?: string })?.id }));
      return { exitCode: 0, json: { ...base, events }, text: events.map((e) => `${e.id}  ${e.type.padEnd(32)} ${e.object ?? ""} ${e.account}${e.livemode ? "" : " (test mode)"}`).join("\n") || "No events." };
    }
    case "calls": {
      const all = env.mailchimp.calls().map((c) => callView(c, hashes)).filter((c) => !flags.switch("failed") || c.status >= 400);
      const calls = lastN(all, flags, 50);
      return { exitCode: 0, json: { ...base, calls }, text: calls.map(formatCall).join("\n") || "No Mailchimp requests." };
    }
    case "logs": {
      const levels = ["debug", "info", "warn", "error"] as const;
      const level = flags.choice("level", levels) ?? "debug";
      const message = flags.string("message");
      const entries = lastN(
        env.app.logger.entries().filter((e) => levels.indexOf(e.level) >= levels.indexOf(level) && (!message || e.msg.includes(message))),
        flags,
        50,
      );
      return { exitCode: 0, json: { ...base, logs: entries }, text: entries.map((e) => JSON.stringify(e)).join("\n") || "No log lines." };
    }
    case "alerts": {
      const alerts = env.app.alerts.fired();
      return { exitCode: 0, json: { ...base, alerts }, text: alerts.map((a) => `${a.at} ${a.severity} ${a.type}: ${a.message}`).join("\n") || "No alerts." };
    }
    case "emails": {
      const emails = env.mailchimp.sentEmails();
      return { exitCode: 0, json: { ...base, emails }, text: emails.map((e) => `${e.sentAt} ${e.kind} -> ${e.to} (${e.listId}) "${e.subject}"`).join("\n") || "No emails sent." };
    }
  }
  throw new UsageError(`Unknown command "${command}".`);
}

function formatMember(m: { merchant: string; email: string; status: string | null; tags: string[]; mergeFields: Record<string, string | undefined> }): string {
  const fields = Object.entries(m.mergeFields)
    .map(([k, v]) => `${k}=${v ?? ""}`)
    .join(" ");
  return `${m.merchant} ${m.email}: ${m.status ?? "not in Mailchimp"}${m.tags.length ? ` tags=${m.tags.join(",")}` : ""}${fields ? ` ${fields}` : ""}`;
}

function formatCall(c: { at: string; method: string; path: string; email?: string; status: number; error?: string }): string {
  return `${c.at} ${c.method.padEnd(6)} ${c.path}${c.email ? ` (${c.email})` : ""} -> ${c.status}${c.error ? ` ${c.error}` : ""}`;
}

function formatStep(record: StepRecord): string {
  const head = `Step ${record.n}: ${shellJoin(record.command)}`;
  const body = record.error ? `  ERROR ${record.error}` : `  ${record.summary}`;
  const result = record.result && !("response" in record.result && Object.keys(record.result).length === 1)
    ? `\n  result: ${Object.entries(record.result).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(" ")}`
    : record.result
      ? `\n  result: ${JSON.stringify(record.result)}`
      : "";
  return `${head}\n${body}${result}\n${formatObservation(record.observation, formatMember, formatCall)}`;
}
