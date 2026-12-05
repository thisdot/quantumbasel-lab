import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Clock } from "../clock.js";

export interface Alert {
  at: string;
  /** Stable identifier, e.g. "disk.usage_high". */
  type: string;
  severity: "warning" | "critical";
  message: string;
  details?: Record<string, unknown>;
}

/**
 * Where alerts go. In production this paged the on-call channel; in the lab
 * it is a JSON-lines file (var/alerts.jsonl) or an in-memory list.
 */
export interface AlertSink {
  fire(alert: Omit<Alert, "at">): void;
  fired(): ReadonlyArray<Alert>;
}

export function createAlertSink(clock: Clock, file?: string): AlertSink {
  const alerts: Alert[] = [];
  if (file) mkdirSync(dirname(file), { recursive: true });
  return {
    fire(alert) {
      const entry: Alert = { at: new Date(clock.now()).toISOString(), ...alert };
      alerts.push(entry);
      if (file) appendFileSync(file, JSON.stringify(entry) + "\n");
    },
    fired: () => alerts,
  };
}
