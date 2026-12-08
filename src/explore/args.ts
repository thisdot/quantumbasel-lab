/** Command-line parsing for `npm run explore`. Long flag names only. */

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** Flags that take no value. Every other flag takes the next word as its value. */
const SWITCHES = new Set(["json", "reverse", "at-period-end", "test-mode", "expect-same", "failed", "help"]);

export interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | true>;
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!;
    if (!word.startsWith("--")) {
      positionals.push(word);
      continue;
    }
    const eq = word.indexOf("=");
    const name = eq === -1 ? word.slice(2) : word.slice(2, eq);
    if (!name) throw new UsageError(`Unexpected "${word}".`);
    if (eq !== -1) {
      flags.set(name, word.slice(eq + 1));
    } else if (SWITCHES.has(name)) {
      flags.set(name, true);
    } else {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`--${name} needs a value.`);
      flags.set(name, value);
      i++;
    }
  }
  return { positionals, flags };
}

/** Typed access to parsed flags. */
export class Flags {
  constructor(private readonly parsed: ParsedArgs) {}

  string(name: string): string | undefined {
    const value = this.parsed.flags.get(name);
    if (value === true) throw new UsageError(`--${name} needs a value.`);
    return value;
  }

  required(name: string, what: string): string {
    const value = this.string(name);
    if (value === undefined || value === "") throw new UsageError(`--${name} is required (${what}).`);
    return value;
  }

  number(name: string): number | undefined {
    const value = this.string(name);
    if (value === undefined) return undefined;
    const n = Number(value);
    if (!Number.isFinite(n)) throw new UsageError(`--${name} must be a number, got "${value}".`);
    return n;
  }

  integer(name: string, min = 0): number | undefined {
    const n = this.number(name);
    if (n !== undefined && (!Number.isInteger(n) || n < min)) {
      throw new UsageError(`--${name} must be a whole number of at least ${min}.`);
    }
    return n;
  }

  switch(name: string): boolean {
    const value = this.parsed.flags.get(name);
    return value === true || value === "true";
  }

  choice<T extends string>(name: string, choices: readonly T[]): T | undefined {
    const value = this.string(name);
    if (value === undefined) return undefined;
    if (!(choices as readonly string[]).includes(value)) {
      throw new UsageError(`--${name} must be one of: ${choices.join(", ")}.`);
    }
    return value as T;
  }
}

const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** "30s", "10m", "2h", "3d" → milliseconds. */
export function parseDuration(text: string): number {
  const match = /^(\d+)(s|m|h|d)$/.exec(text.trim());
  if (!match) throw new UsageError(`"${text}" isn't a duration. Use a whole number and a unit: 30s, 10m, 2h or 3d.`);
  const ms = Number(match[1]) * UNITS[match[2]!]!;
  if (ms <= 0) throw new UsageError("The duration must be more than zero.");
  if (ms > 31 * UNITS.d!) throw new UsageError("Advance at most 31d at a time.");
  return ms;
}
