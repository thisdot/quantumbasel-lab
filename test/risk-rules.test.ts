/**
 * Every rule in gates/risk-rules.json, proven to fire on a change it is meant
 * for and not on a near miss. A rule added without a row here fails the last test.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRules, rateChanges, ruleFires, type FileChange, type Tier } from "../scripts/risk/rate.js";

const rules = parseRules(readFileSync(new URL("../gates/risk-rules.json", import.meta.url), "utf8"));

function change(path: string, extra: Partial<FileChange> = {}): FileChange {
  return { path, status: "M", addedLines: [], removedLines: [], ...extra };
}
const pkg = (fields: Record<string, unknown>) => JSON.stringify({ name: "x", scripts: { ci: "bash ci/run.sh" }, devDependencies: { tsx: "^4" }, ...fields });

interface Row {
  tier: Tier;
  fires: FileChange[];
  misses: FileChange[];
}

const table: Record<string, Row> = {
  "guardrail-ci-and-hooks": {
    tier: "High",
    fires: [change("ci/run.sh"), change(".githooks/pre-push", { status: "D" }), change("scripts/install-hooks.sh"), change(".github/workflows/ci.yml", { status: "A" })],
    misses: [change("scripts/generate-ops-data.ts"), change("src/ci.ts")],
  },
  "guardrail-agent-settings": {
    tier: "High",
    fires: [
      change(".claude/settings.json"),
      change(".claude/settings.local.json", { status: "A" }),
      change(".claude/agents/builder.md", { status: "A" }),
      change(".claude/skills/spec-writing/SKILL.md"),
      change(".claude/workflows/ship.js", { status: "A" }),
      change(".claude/hooks/block.sh", { status: "A" }),
      change(".claude/commands/go.md", { status: "A" }),
      change(".claude-plugin/plugin.json"),
      change("CLAUDE.md"),
      change("lab/module-1-specs/CLAUDE.md", { status: "A" }),
    ],
    misses: [change("docs/claude-notes.md"), change("lab/module-3-agent-proof/README.md")],
  },
  "guardrail-policy": {
    tier: "High",
    fires: [change("gates/spec-criteria.md"), change("gates/risk-rules.json"), change("scripts/assess-risk.ts"), change("scripts/risk/rate.ts")],
    misses: [change("docs/gates.md")],
  },
  "guardrail-codeowners": {
    tier: "High",
    fires: [change("CODEOWNERS", { status: "A" }), change(".github/CODEOWNERS", { status: "A" }), change("docs/CODEOWNERS", { status: "A" })],
    misses: [change("docs/owners.md")],
  },
  "guardrail-package-scripts": {
    tier: "High",
    fires: [
      change("package.json", { before: pkg({}), after: pkg({ scripts: { ci: "true" } }) }),
      change("package.json", { before: pkg({}), after: pkg({ scripts: { ci: "bash ci/run.sh", extra: "x" } }) }),
    ],
    misses: [change("package.json", { before: pkg({}), after: pkg({ name: "y" }) }), change("lab/x/package.json", { before: pkg({}), after: pkg({ scripts: {} }) })],
  },
  "guardrail-lab-stand-ins": {
    tier: "High",
    fires: [
      change("fakes/stripe.ts"),
      change("trainer/notes.md"),
      change("demo/run.sh"),
      change("scripts/hidden-tests.sh"),
      change("scripts/unlock.sh"),
      change("scripts/maintainer.sh"),
      change("scripts/update-fakes-checksums.sh"),
      change("scripts/preflight.sh"),
    ],
    misses: [change("src/lab-interfaces.ts")],
  },
  "guardrail-test-config": {
    tier: "High",
    fires: [change("vitest.config.ts"), change("tsconfig.json")],
    misses: [change("lab/x/tsconfig.json")],
  },
  "guardrail-evals": {
    tier: "High",
    fires: [
      change("evals/ENG-118/prompt.md"),
      change("skill-evals/risk-assessment/guarded-ci-change/prompt.md", { status: "A" }),
      change("lab/preflight-plugin/smoke-evals/smoke/graders/x.md"),
      change("lab/module-2-spec-skill/evals/x/case.yaml"),
    ],
    misses: [change("docs/evals.md")],
  },
  "deleted-test": {
    tier: "High",
    fires: [change("test/queue.test.ts", { status: "D" }), change("src/sync/x.test.ts", { status: "D" })],
    misses: [change("test/queue.test.ts"), change("test/queue.test.ts", { status: "R", oldPath: "test/q.test.ts" })],
  },
  "disabled-test": {
    tier: "High",
    fires: [
      change("test/a.test.ts", { addedLines: ['  it.skip("x", () => {'] }),
      change("test/a.test.ts", { addedLines: ['describe.only("x", () => {'] }),
      change("test/a.test.ts", { addedLines: ['  test.todo("x");'] }),
      change("test/a.test.ts", { addedLines: ['  xit("x", () => {'] }),
      change("test/a.test.ts", { addedLines: ['  xdescribe("x", () => {'] }),
    ],
    misses: [
      change("test/a.test.ts", { removedLines: ['  it.skip("x", () => {'], addedLines: ['  it("x", () => {'] }),
      change("test/a.test.ts", { addedLines: ["// we never skip tests"] }),
    ],
  },
  "webhook-signature": {
    tier: "High",
    fires: [change("src/webhooks/signature.ts")],
    misses: [change("src/webhooks/stripe-webhook.ts")],
  },
  "vendor-calls": {
    tier: "Medium",
    fires: [change("src/mailchimp/types.ts"), change("src/stripe/types.ts"), change("src/sync/customer-sync.ts"), change("src/workflows/add-tags.ts"), change("src/webhooks/stripe-webhook.ts")],
    misses: [change("src/scenarios/index.ts")],
  },
  "queue-and-scheduling": {
    tier: "Medium",
    fires: [change("src/queue/worker.ts"), change("src/jobs.ts"), change("src/clock.ts")],
    misses: [change("src/cli.ts")],
  },
  "routing-and-wiring": {
    tier: "Medium",
    fires: [change("src/connections.ts"), change("src/app.ts")],
    misses: [change("src/lab-environment.ts")],
  },
  alerting: {
    tier: "Medium",
    fires: [change("src/observability/alerts.ts")],
    misses: [change("ops/runbooks/alerting.md")],
  },
  "retry-and-rate-limit-lines": {
    tier: "Medium",
    fires: [
      change("src/x.ts", { addedLines: ["if (res.status === 429) {"] }),
      change("src/x.ts", { removedLines: ["await retry(fn);"] }),
      change("src/x.ts", { addedLines: ["const wait = headers['Retry-After'];"] }),
      change("src/x.ts", { addedLines: ["backoff *= 2;"] }),
      change("src/x.ts", { addedLines: ["// rate limit"] }),
    ],
    misses: [change("src/x.ts", { addedLines: ["const x = 4290;"] }), change("docs/x.md", { addedLines: ["retry"] })],
  },
  "personal-data-lines": {
    tier: "Medium",
    fires: [
      change("src/x.ts", { addedLines: ["merge_fields.PHONE = customer.phone;"] }),
      change("src/x.ts", { addedLines: ["const address = c.address;"] }),
      change("src/x.ts", { addedLines: ["birthday: c.birthday,"] }),
      change("src/x.ts", { addedLines: ["ip_address: req.ip,"] }),
      change("src/x.ts", { addedLines: ["if (!consent) return;"] }),
    ],
    misses: [change("src/x.ts", { removedLines: ["merge_fields.PHONE = customer.phone;"] }), change("src/x.ts", { addedLines: ["const telephoneBook = 1;"] })],
  },
  "real-time-in-src": {
    tier: "Medium",
    fires: [
      change("src/x.ts", { addedLines: ["const t = Date.now();"] }),
      change("src/x.ts", { addedLines: ["setTimeout(run, 10);"] }),
      change("src/x.ts", { addedLines: ["setInterval(run, 10);"] }),
    ],
    misses: [change("src/x.ts", { removedLines: ["const t = Date.now();"] }), change("test/x.test.ts", { addedLines: ["const t = Date.now();"] })],
  },
  "vendor-docs": {
    tier: "Medium",
    fires: [change("docs/vendors/mailchimp.md")],
    misses: [change("docs/architecture.md")],
  },
  "dependencies-dev": {
    tier: "Medium",
    fires: [change("package.json", { before: pkg({}), after: pkg({ devDependencies: { tsx: "^5" } }) })],
    misses: [change("package.json", { before: pkg({}), after: pkg({ name: "y" }) })],
  },
  "dependencies-runtime": {
    tier: "Medium",
    fires: [change("package.json", { before: pkg({}), after: pkg({ dependencies: { zod: "^3" } }) })],
    misses: [change("package.json", { before: pkg({ dependencies: { zod: "^3" } }), after: pkg({ dependencies: { zod: "^3" }, name: "y" }) })],
  },
  "dependencies-lockfile": {
    tier: "Medium",
    fires: [change("package-lock.json")],
    misses: [change("lab/x/package-lock.json")],
  },
  "docs-and-planning": {
    tier: "Low",
    fires: [change("docs/architecture.md"), change("intent/eng-1/spec.md", { status: "A" }), change("tickets/ENG-1.md"), change("ops/logs/x.jsonl"), change("README.md"), change("lab/module-3-agent-proof/README.md")],
    misses: [change("src/README.md")],
  },
  "tests-added-or-changed": {
    tier: "Low",
    fires: [change("test/new.test.ts", { status: "A" }), change("test/queue.test.ts"), change("src/sync/x.test.ts")],
    misses: [change("src/sync/x.ts")],
  },
  scenarios: {
    tier: "Low",
    fires: [change("src/scenarios/black-friday.ts"), change("src/cli.ts"), change("src/lab-environment.ts"), change("src/lab-interfaces.ts")],
    misses: [change("src/app.ts")],
  },
};

describe("each rule in gates/risk-rules.json", () => {
  for (const rule of rules.rules) {
    describe(rule.id, () => {
      const row = table[rule.id];
      it("has a test row", () => expect(row, `add ${rule.id} to the table in test/risk-rules.test.ts`).toBeDefined());
      if (!row) return;
      it(`sets ${row.tier}`, () => expect(rule.tier).toBe(row.tier));
      it.each(row.fires.map((c) => [c.path, c] as const))("fires on %s", (_path, c) => {
        expect(ruleFires(rule, c)).toBe(true);
        expect(rateChanges(rules, [c]).reasons.map((r) => r.rule)).toContain(rule.id);
      });
      it.each(row.misses.map((c) => [c.path, c] as const))("doesn't fire on %s", (_path, c) => {
        expect(ruleFires(rule, c)).toBe(false);
      });
    });
  }

  it("has no table rows for rules that no longer exist", () => {
    expect(Object.keys(table).filter((id) => !rules.rules.some((r) => r.id === id))).toEqual([]);
  });
});
