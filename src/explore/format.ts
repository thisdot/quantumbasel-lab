/** Text output and the Markdown record for `npm run explore`. */
import type { CallView, MemberView, Observation } from "./observe.js";
import type { SessionFile } from "./session.js";
import { TRIGGERS } from "./steps.js";

export function helpText(): string {
  const triggers = Object.entries(TRIGGERS)
    .map(([type, what]) => `    ${type.padEnd(31)} ${what}`)
    .join("\n");
  return `Drive the lab one step at a time: fire Stripe events, move the clock, break Mailchimp, and look at what happened.

Usage: npm run -s explore -- <command> [flags]      (-s keeps npm's banner out of --json output)

Every command takes --session <name> (default "default", or $EXPLORE_SESSION) and --json.
State carries across commands: each command replays the session's steps, then does its own.
Records go to var/explore/<session>/: session.json, record.md, app.log.jsonl, mailchimp.calls.jsonl, alerts.jsonl.

Session
  start [--rate-limit <requests per minute>] [--start-time <ISO time>]
                                  Start the session over (Mailchimp unlimited unless --rate-limit).
  reset                           Back to the start, same settings; drops steps, notes and finds.
  history                         The steps so far, with notes and finds.
  replay [--expect-same]          Rebuild from the steps against the current code and name the steps whose
                                  results differ from the recording (a fix shows up here).

Steps (each is recorded, and prints what it caused: Stripe events, Mailchimp requests, logs, alerts, members)
  trigger <event> [--merchant coffee|bikes|pharmacy|unconnected] [flags]
${triggers}
  redeliver <evt_id>              Stripe delivers an earlier event again, same id.
  hold-webhooks                   Stripe holds webhooks from now on...
  release-webhooks [--reverse]    ...and delivers them, in order or reversed.
  advance <duration>              Move time: 30s, 10m, 2h, 3d. The worker runs every minute.
  mailchimp fail [--count 1] [--status 429]       The next requests fail.
  mailchimp outage [--status 503] | mailchimp recover
  mailchimp unsubscribe --email <email> [--merchant]   The person clicks unsubscribe in a campaign.
  mailchimp confirm-opt-in --email <email> [--merchant]
  mailchimp send-campaign [--subject <text>] [--merchant]
  workflow add-tags --tags <a,b> [--customer cus_…] [--run-id <id>]   A Stripe Workflows step calls the app.

Look (changes nothing)
  state                           Clock, queue, totals, metrics and every member the session has seen.
  member --email <email> [--merchant]   One member, its Stripe events and every Mailchimp request about it.
  events [--type <prefix>] [--last N]
  calls [--failed] [--last N]     Mailchimp requests.
  logs [--level debug|info|warn|error] [--message <text>] [--last N]
  alerts | emails

Record
  note "<text>"                   What you noticed, after the latest step.
  find --title "<text>" [--step N] [--test <file> [--test-name <pattern>]]
                                  A find. With --test it is recorded only if that test fails now.
  report [--output <path>]        Print record.md, and copy it to <path> (for example next to the intent).

Exit codes: 0 done; 1 the step raised an error (recorded), a --test passed or ran nothing, or replay
--expect-same saw a difference; 2 the command was wrong, or another command is running on the
same session, and nothing changed. Run one command at a time per session.`;
}

type MemberFormatter = (m: MemberView) => string;
type CallFormatter = (c: CallView) => string;

export function formatObservation(o: Observation, member: MemberFormatter, call: CallFormatter): string {
  const lines: string[] = [];
  lines.push(`  clock ${o.clock}, queue ${o.queueDepth} waiting${o.queueDepth ? " (advance time to process)" : ""}`);
  if (o.events.length) {
    const shown = o.events.slice(0, 12).map((e) => `${e.id} ${e.type}${e.livemode ? "" : " (test)"}`);
    lines.push(`  Stripe sent ${o.events.length}: ${shown.join(", ")}${o.events.length > 12 ? ", …" : ""}`);
  }
  if (o.mailchimpCalls.length) {
    const failed = o.mailchimpCalls.filter((c) => c.status >= 400);
    lines.push(`  Mailchimp: ${o.mailchimpCalls.length} request${o.mailchimpCalls.length === 1 ? "" : "s"}, ${failed.length} failed`);
    const shown = o.mailchimpCalls.length <= 8 ? o.mailchimpCalls : [...failed.slice(0, 8)];
    for (const c of shown) lines.push(`    ${call(c)}`);
    if (shown.length < o.mailchimpCalls.length) lines.push(`    (${o.mailchimpCalls.length - shown.length} more; "calls" lists them)`);
  }
  const counts = Object.entries(o.logCounts);
  if (counts.length) lines.push(`  logs: ${counts.map(([msg, n]) => `${msg} x${n}`).join(", ")}`);
  for (const w of o.warnings.slice(0, 5)) lines.push(`  ${w.level.toUpperCase()} ${JSON.stringify(w)}`);
  if (o.warnings.length > 5) lines.push(`  (${o.warnings.length - 5} more warnings; "logs --level warn" lists them)`);
  for (const a of o.alerts) lines.push(`  ALERT ${a.severity} ${a.type}: ${a.message}`);
  for (const e of o.emailsSent) lines.push(`  email ${e.kind} -> ${e.to} "${e.subject}"`);
  for (const m of o.members) lines.push(`  member ${member(m)}`);
  return lines.join("\n");
}

/** A command line as you'd type it, quoting words with spaces. */
export function shellJoin(words: readonly string[]): string {
  return words.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`)).join(" ");
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** The record a reviewer reads without rerunning anything. */
export function renderRecord(session: SessionFile, dir: string, commit: string | undefined): string {
  const out: string[] = [];
  out.push(`# Exploration record: ${session.name}`);
  out.push("");
  out.push(
    `Lab start ${session.settings.start}, Mailchimp ${session.settings.rateLimit !== undefined ? `limited to ${session.settings.rateLimit} requests a minute` : "unlimited"}${
      commit ? `, code at ${commit}` : ""
    }. ${session.steps.length} steps, ${session.finds.length} find${session.finds.length === 1 ? "" : "s"} (${session.finds.filter((f) => f.status === "failing test").length} with a failing test).`,
  );
  out.push("");
  out.push(`Show it again: \`npm run explore -- replay --session ${session.name}\` (names any step whose result changed, for example after a fix). Raw records: \`${dir}/\`.`);
  out.push("");
  out.push("## Finds");
  out.push("");
  if (session.finds.length) {
    out.push("| # | Find | Step | Status | Test |");
    out.push("| --- | --- | --- | --- | --- |");
    for (const f of session.finds) {
      out.push(`| ${f.n} | ${cell(f.title)} | ${f.step} | ${f.status} | ${f.test ? `\`${f.test}\`${f.testName ? ` "${cell(f.testName)}"` : ""}` : "none yet"} |`);
    }
    out.push("");
    out.push("A lead is not a result until a test fails because of it.");
  } else {
    out.push("None recorded.");
  }
  out.push("");
  out.push("## Steps");
  out.push("");
  if (!session.steps.length) out.push("No steps yet.");
  for (const s of session.steps) {
    const o = s.observation;
    out.push(`${s.n}. \`${shellJoin(s.command)}\``);
    out.push(`   - ${s.error ? `**Error:** ${s.error}` : s.summary}`);
    const failed = o.mailchimpCalls.filter((c) => c.status >= 400);
    const facts = [
      `clock ${o.clock}`,
      `queue ${o.queueDepth}`,
      o.events.length ? `${o.events.length} Stripe events` : "",
      o.mailchimpCalls.length ? `${o.mailchimpCalls.length} Mailchimp requests (${failed.length} failed)` : "",
    ].filter(Boolean);
    out.push(`   - ${facts.join(", ")}`);
    for (const c of failed.slice(0, 5)) out.push(`   - Mailchimp ${c.method} ${c.email ?? c.path} -> ${c.status}${c.error ? ` ${c.error}` : ""}`);
    for (const w of o.warnings.slice(0, 5)) out.push(`   - Log ${w.level}: \`${w.msg}\` ${JSON.stringify(Object.fromEntries(Object.entries(w).filter(([k]) => !["ts", "level", "msg"].includes(k))))}`);
    for (const a of o.alerts) out.push(`   - Alert ${a.severity} \`${a.type}\`: ${a.message}`);
    for (const e of o.emailsSent.slice(0, 5)) out.push(`   - Email ${e.kind} to ${e.to}`);
    for (const m of o.members) out.push(`   - Member ${m.merchant} ${m.email}: ${m.status ?? "not in Mailchimp"}${m.tags.length ? `, tags ${m.tags.join(",")}` : ""}`);
    for (const n of session.notes.filter((x) => x.afterStep === s.n)) out.push(`   - Note: ${n.text}`);
  }
  const early = session.notes.filter((x) => x.afterStep === 0);
  if (early.length) {
    out.push("");
    out.push("## Notes before the first step");
    out.push("");
    for (const n of early) out.push(`- ${n.text}`);
  }
  out.push("");
  return out.join("\n");
}
