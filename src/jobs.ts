import type { Clock } from "./clock.js";
import type { Logger } from "./observability/logger.js";

type JobFn = () => Promise<void>;

interface Job {
  name: string;
  runAt: number;
  fn: JobFn;
  /** If set, the job is rescheduled this many ms after each run. */
  everyMs?: number;
}

/**
 * Minimal in-process job scheduler. In production this was a cron container;
 * here it is driven by `runDue()` so tests can step through time.
 */
export class JobQueue {
  private jobs: Job[] = [];

  constructor(
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {}

  /** Run `fn` once, `delayMs` from now. */
  schedule(name: string, delayMs: number, fn: JobFn): void {
    this.jobs.push({ name, runAt: this.clock.now() + delayMs, fn });
  }

  /** Run `fn` every `everyMs`, first run `everyMs` from now. */
  every(name: string, everyMs: number, fn: JobFn): void {
    this.jobs.push({ name, runAt: this.clock.now() + everyMs, fn, everyMs });
  }

  pending(): ReadonlyArray<{ name: string; runAt: number }> {
    return this.jobs.map(({ name, runAt }) => ({ name, runAt }));
  }

  /** Run every job whose time has come, including jobs scheduled while running. */
  async runDue(): Promise<number> {
    let ran = 0;
    for (;;) {
      const now = this.clock.now();
      const due = this.jobs
        .filter((job) => job.runAt <= now)
        .sort((a, b) => a.runAt - b.runAt)[0];
      if (!due) return ran;

      this.jobs = this.jobs.filter((job) => job !== due);
      if (due.everyMs) {
        this.jobs.push({ ...due, runAt: due.runAt + due.everyMs });
      }
      try {
        await due.fn();
        this.logger.debug("job.completed", { job: due.name });
      } catch (error) {
        this.logger.error("job.failed", { job: due.name, error: String(error) });
      }
      ran += 1;
    }
  }
}
