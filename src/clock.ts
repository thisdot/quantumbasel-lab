/**
 * All time in the app goes through a Clock so tests can control it.
 * Never call Date.now(), setTimeout or setInterval directly in src/.
 */
export interface Clock {
  now(): number;
  /** Wait for `ms`. On the fake clock this advances time instead of waiting. */
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export class FakeClock implements Clock {
  private current: number;

  constructor(start: Date | number = Date.parse("2026-12-08T08:00:00Z")) {
    this.current = typeof start === "number" ? start : start.getTime();
  }

  now(): number {
    return this.current;
  }

  async sleep(ms: number): Promise<void> {
    this.advance(ms);
  }

  advance(ms: number): void {
    if (ms < 0) throw new Error("FakeClock cannot go backwards");
    this.current += ms;
  }
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
