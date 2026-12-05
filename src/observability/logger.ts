import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Clock } from "../clock.js";

export type Level = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  ts: string;
  level: Level;
  msg: string;
  [key: string]: unknown;
}

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  entries(): ReadonlyArray<LogEntry>;
}

/**
 * Structured JSON-lines logger. Keeps entries in memory and, if `file` is
 * given, appends each one to that file (this is how ops/logs/ was produced).
 */
export function createLogger(clock: Clock, file?: string): Logger {
  const buffer: LogEntry[] = [];
  if (file) mkdirSync(dirname(file), { recursive: true });

  const write = (level: Level, msg: string, fields: Record<string, unknown> = {}) => {
    const entry: LogEntry = { ts: new Date(clock.now()).toISOString(), level, msg, ...fields };
    buffer.push(entry);
    if (file) appendFileSync(file, JSON.stringify(entry) + "\n");
  };

  return {
    debug: (msg, fields) => write("debug", msg, fields),
    info: (msg, fields) => write("info", msg, fields),
    warn: (msg, fields) => write("warn", msg, fields),
    error: (msg, fields) => write("error", msg, fields),
    entries: () => buffer,
  };
}
