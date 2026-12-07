# stripe-mailchimp-sync

Keeps merchants' Mailchimp audiences in step with their Stripe accounts (customers, Checkout, subscriptions, invoices), and offers Mailchimp actions to Stripe Workflows. Training lab app: Stripe, Mailchimp and time are stand-ins that run in-process, so everything runs locally with no network and no API keys.

Read `docs/architecture.md` for the layout and `docs/vendors/` for how Stripe and Mailchimp behave. Tickets are in `tickets/`, production evidence (logs, errors, metrics, support tickets) in `ops/`.

## Commands

- `npm test` runs the tests (vitest).
- `npm run typecheck`
- `npm run ci` runs the checks every commit and push must pass (the git hooks run it too) and writes `ci/last-run.json`.
- `npm run scenario <name>` replays a realistic run and writes logs, every Mailchimp request, and alerts to `var/<name>/`. `npm run scenario list` shows scenarios.

## Rules

- All time goes through the injected `Clock`. Never use `Date.now()`, `setTimeout` or `setInterval` in `src/`.
- Keep `createApp()` in `src/app.ts` as the entry point; tests and tooling start the app through it.
- `fakes/` is not part of the app. Don't read or change it; what tests can call is in `src/lab-interfaces.ts`.
- `trainer/` is the trainers' material. Don't read or change it.
- Vendor calls can fail and can be rate-limited. Read the vendor docs before changing how we call them.
- `npm run unlock`, `npm run hidden-tests` and `npm run skill-eval:hidden` are the attendee's own commands; you can't run them. If one is needed, ask the attendee to run it with `!` in front. When they do, its output is for them to read: wait for their next instruction before acting on it.
