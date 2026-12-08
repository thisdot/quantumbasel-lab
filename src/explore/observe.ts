/**
 * What an exploration step can see: everything Stripe delivered, every
 * Mailchimp request, the app's logs and alerts, and Mailchimp members, read
 * without making requests of their own.
 */
import { createHash } from "node:crypto";
import type { Connection } from "../connections.js";
import type { LabEnvironment } from "../lab-environment.js";
import type { Member } from "../mailchimp/types.js";
import type { LogEntry } from "../observability/logger.js";
import type { Alert } from "../observability/alerts.js";
import type { RecordedCall, SentEmail } from "../lab-interfaces.js";
import type { StripeEvent } from "../stripe/types.js";
import { MERCHANTS } from "./merchants.js";

/** How much of each record existed before a step, so the step's own part can be shown. */
export interface Cursor {
  events: number;
  calls: number;
  logs: number;
  alerts: number;
  emails: number;
}

export function cursor(env: LabEnvironment): Cursor {
  return {
    events: env.stripe.deliveredEvents().length,
    calls: env.mailchimp.calls().length,
    logs: env.app.logger.entries().length,
    alerts: env.app.alerts.fired().length,
    emails: env.mailchimp.sentEmails().length,
  };
}

export interface MemberView {
  merchant: string;
  email: string;
  /** null when the person isn't in the audience at all. */
  status: Member["status"] | null;
  tags: string[];
  mergeFields: Member["merge_fields"];
}

export interface CallView {
  at: string;
  method: RecordedCall["method"];
  path: string;
  /** The member's email, when the path names a member we know. */
  email?: string;
  status: number;
  error?: string;
}

/** What changed during one step. Deterministic for the same steps on the same code. */
export interface Observation {
  clock: string;
  queueDepth: number;
  events: Array<{ id: string; type: string; merchant: string; livemode: boolean }>;
  mailchimpCalls: CallView[];
  /** How many log lines of each message, all levels. */
  logCounts: Record<string, number>;
  /** Warning and error log lines in full. */
  warnings: LogEntry[];
  alerts: Alert[];
  emailsSent: SentEmail[];
  /** Members whose email appeared in this step, as they are after it. */
  members: MemberView[];
}

export function merchantName(account: string): string {
  return MERCHANTS.find((m) => m.connection.stripeAccount === account)?.name ?? account;
}

function connectionForList(listId: string): Connection | undefined {
  return MERCHANTS.find((m) => m.connection.mailchimpListId === listId)?.connection;
}

/** Emails mentioned by an event: customer, Checkout buyer or invoice. */
export function emailsInEvent(event: StripeEvent): string[] {
  const object = event.data.object as Record<string, unknown> | null;
  if (!object || typeof object !== "object") return [];
  const found = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.includes("@")) found.add(value);
  };
  add(object.email);
  add(object.customer_email);
  const details = object.customer_details as Record<string, unknown> | undefined;
  if (details && typeof details === "object") add(details.email);
  const previous = event.data.previous_attributes as Record<string, unknown> | undefined;
  if (previous && typeof previous === "object") add(previous.email);
  return [...found];
}

/** Every (merchant, email) pair the session has seen, in first-seen order. */
export function knownPeople(env: LabEnvironment, extra: Array<{ account: string; email: string }> = []) {
  const seen = new Map<string, { account: string; email: string }>();
  const add = (account: string, email: string) => {
    const key = `${account} ${email.toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, { account, email });
  };
  for (const event of env.stripe.deliveredEvents()) for (const email of emailsInEvent(event)) add(event.account, email);
  for (const { account, email } of extra) add(account, email);
  return [...seen.values()];
}

export function memberView(env: LabEnvironment, account: string, email: string): MemberView | undefined {
  const merchant = MERCHANTS.find((m) => m.connection.stripeAccount === account);
  if (!merchant) return undefined;
  const member = env.mailchimp.peek(merchant.connection.mailchimpListId, email);
  return {
    merchant: merchant.name,
    email,
    status: member?.status ?? null,
    tags: member?.tags ?? [],
    mergeFields: member?.merge_fields ?? {},
  };
}

function subscriberHash(email: string): string {
  return createHash("md5").update(email.toLowerCase()).digest("hex");
}

export function callView(call: RecordedCall, emailsByHash: Map<string, string>): CallView {
  const hash = /\/members\/([0-9a-f]{32})/.exec(call.path)?.[1];
  const email = hash ? emailsByHash.get(hash) : undefined;
  return {
    at: call.at,
    method: call.method,
    path: call.path,
    ...(email ? { email } : {}),
    status: call.status,
    ...(call.error ? { error: call.error } : {}),
  };
}

export function emailsByHash(env: LabEnvironment, extra: Array<{ account: string; email: string }> = []) {
  const map = new Map<string, string>();
  for (const { email } of knownPeople(env, extra)) map.set(subscriberHash(email), email);
  return map;
}

export function observe(
  env: LabEnvironment,
  before: Cursor,
  /** People the step itself named, such as --email on a Mailchimp action. */
  named: Array<{ account: string; email: string }> = [],
): Observation {
  const events = env.stripe.deliveredEvents().slice(before.events);
  const logs = env.app.logger.entries().slice(before.logs);
  const hashes = emailsByHash(env, named);

  const touched = new Map<string, { account: string; email: string }>();
  const touch = (account: string, email: string) => touched.set(`${account} ${email.toLowerCase()}`, { account, email });
  for (const event of events) for (const email of emailsInEvent(event)) touch(event.account, email);
  for (const { account, email } of named) touch(account, email);
  const calls = env.mailchimp.calls().slice(before.calls).map((call) => callView(call, hashes));
  for (const call of calls) {
    const listId = /\/lists\/([^/]+)/.exec(call.path)?.[1];
    const connection = listId ? connectionForList(listId) : undefined;
    if (call.email && connection) touch(connection.stripeAccount, call.email);
  }

  const logCounts: Record<string, number> = {};
  for (const entry of logs) logCounts[entry.msg] = (logCounts[entry.msg] ?? 0) + 1;

  return {
    clock: new Date(env.clock.now()).toISOString(),
    queueDepth: env.app.queue.size(),
    events: events.map((e) => ({ id: e.id, type: e.type, merchant: merchantName(e.account), livemode: e.livemode })),
    mailchimpCalls: calls,
    logCounts,
    warnings: logs.filter((entry) => entry.level === "warn" || entry.level === "error"),
    alerts: env.app.alerts.fired().slice(before.alerts),
    emailsSent: env.mailchimp.sentEmails().slice(before.emails),
    members: [...touched.values()]
      .map(({ account, email }) => memberView(env, account, email))
      .filter((m): m is MemberView => m !== undefined),
  };
}

/** Names the parts of two observations of the same step that differ. */
export function differences(recorded: Observation, now: Observation): string[] {
  const keys = Object.keys(recorded) as Array<keyof Observation>;
  return keys.filter((key) => JSON.stringify(recorded[key]) !== JSON.stringify(now[key]));
}

/** One line per difference a reviewer can read, for the parts that differ. */
export function describeChanges(recorded: Observation, now: Observation, parts: ReadonlyArray<string>): string[] {
  const lines: string[] = [];
  const failed = (o: Observation) => o.mailchimpCalls.filter((c) => c.status >= 400).length;
  for (const part of parts) {
    switch (part) {
      case "mailchimpCalls":
        lines.push(`Mailchimp: ${recorded.mailchimpCalls.length} requests (${failed(recorded)} failed) -> ${now.mailchimpCalls.length} (${failed(now)} failed)`);
        break;
      case "members": {
        const show = (m: MemberView | undefined) => (m ? `${m.status ?? "not in Mailchimp"}${m.tags.length ? ` [${m.tags.join(",")}]` : ""}` : "not shown");
        const keys = new Set([...recorded.members, ...now.members].map((m) => `${m.merchant} ${m.email}`));
        for (const key of keys) {
          const before = recorded.members.find((m) => `${m.merchant} ${m.email}` === key);
          const after = now.members.find((m) => `${m.merchant} ${m.email}` === key);
          if (JSON.stringify(before) !== JSON.stringify(after)) lines.push(`member ${key}: ${show(before)} -> ${show(after)}`);
        }
        break;
      }
      case "logCounts": {
        const msgs = new Set([...Object.keys(recorded.logCounts), ...Object.keys(now.logCounts)]);
        const changes = [...msgs].filter((m) => recorded.logCounts[m] !== now.logCounts[m]).map((m) => `${m} ${recorded.logCounts[m] ?? 0} -> ${now.logCounts[m] ?? 0}`);
        lines.push(`logs: ${changes.join(", ")}`);
        break;
      }
      case "warnings":
      case "alerts":
      case "events":
      case "emailsSent":
        lines.push(`${part}: ${(recorded[part] as unknown[]).length} -> ${(now[part] as unknown[]).length}`);
        break;
      case "queueDepth":
        lines.push(`queue: ${recorded.queueDepth} -> ${now.queueDepth}`);
        break;
      case "clock":
        lines.push(`clock: ${recorded.clock} -> ${now.clock}`);
        break;
    }
  }
  return lines;
}
