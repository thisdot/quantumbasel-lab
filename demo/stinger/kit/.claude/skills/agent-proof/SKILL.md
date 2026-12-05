---
name: agent-proof
description: Use when building a change from a spec, to prove each acceptance criterion with evidence before calling it done.
---

"Done" means every acceptance criterion in `intent/<id>/spec.md` has evidence a reviewer can check without running anything.

1. **Tests first, against the whole system.** For each criterion, write the test from `plan.md` against `createLabEnvironment()` (`src/lab-environment.ts`). Drive it like Stripe would (`env.stripe.*`, including `redeliver`, `holdWebhooks`/`releaseWebhooks("reverse")`), inject Mailchimp failures (`env.mailchimp.failNext`), and assert on `env.mailchimp.peek` and `env.mailchimp.calls()`. Name each test after its criterion id, e.g. `AC-3: ...`. Put new tests in a new file under `test/`. Test through the lab environment and the app's existing entry points, not new internal modules, so the same tests also run on the code before the change; add unit tests for internals on top if you want them.
2. **See them fail.** Run them before the change. A test that passes before the change proves nothing; fix the test.
3. **Build until they pass.** Then run `npm run ci`. All of it must pass.
4. **Show what it did.** Add a scenario to `src/scenarios/index.ts` that a person can read: a few realistic buyers, then one line per person with what Mailchimp holds. Use only `env.stripe`, `env.advance` and `env.mailchimp.peek`, so the same scenario also runs on the code before the change. Run it with `npm run scenario -- <name>`.
5. **Write `intent/<id>/evidence.md`:** a table with one row per criterion (id, what it requires, test name, result), the scenario output, and the Mailchimp requests that matter, quoted from `var/<name>/mailchimp.calls.jsonl`.

Never change `fakes/`, the existing tests' expectations, or `gates/`. If a criterion can't be met, say so in `evidence.md`; don't weaken the test.
