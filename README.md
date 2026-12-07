# QuantumBasel Claude Code lab

The lab repo for the two-day Claude Code training at QuantumBasel (8–9 December 2026), run by This Dot Labs.

Everything here runs on your laptop through your own Claude Code seat. There are **no API keys**, no cloud services and no network calls: Stripe, Mailchimp, the queue and even time are faked inside one Node process.

## Get set up

```bash
git clone https://github.com/thisdot/quantumbasel-lab
cd quantumbasel-lab
npm run preflight
```

You need macOS, Node 20+, git 2.31+, and Claude Code 2.1.269 or newer, signed in. Run Claude Code in a terminal (the VS Code terminal is fine) rather than the extension's chat panel: the exercises use `!` to run commands yourself, which only the terminal version has. The preflight checks all of it and tells you how to fix anything red. It ends with a one-case `claude plugin eval` that proves the module 2 evals work on your machine (one short model call on your seat, about a minute). `npm run preflight skip-eval` skips that for a quick rerun.

### If your machine won't cooperate

Open the repo in the devcontainer (VS Code: **Dev Containers: Reopen in Container**, or GitHub Codespaces). It has Node, git and Claude Code preinstalled. Sign in to Claude Code inside it.

## The app

A small Stripe app that keeps merchants' **Mailchimp** audiences in step with their **Stripe** accounts (customers, Checkout purchases, subscriptions and invoices), and offers Mailchimp actions to Stripe Workflows. Many merchants install it; the lab environment runs three example merchants: a coffee roaster, a bike shop and a pharmacy.

```bash
npm test                          # the test suite
npm run scenario list             # realistic runs you can replay
npm run scenario black-friday     # writes logs, Mailchimp calls and alerts to var/black-friday/
npm run ci                        # the checks git hooks run on every commit and push; result in ci/last-run.json
```

| Where | What |
| --- | --- |
| `src/` | The app. Start at `src/app.ts`. |
| `docs/` | Architecture and the vendors' API notes |
| `tickets/` | The team's tracker, as files |
| `ops/` | What production shows you: support tickets, logs, error reports, metrics, alerts |
| `gates/` | Our team's criteria for approving work |
| `intent/` | Where your intents, specs and plans go, one folder per ticket (`intent/<ticket>/`) |
| `lab/` | Exercises, one folder per module |
| `fakes/` | The stand-ins for Stripe and Mailchimp. Not part of the app: don't read or change it. |
| `trainer/` | The trainers' material, including what they check your build against. Please don't open it: the exercises only work if you find the rules yourself. |

There's no CI server. `npm install` sets up git hooks that run `npm run ci` (fakes unchanged, typecheck, tests) before every commit and push.

## Commands

Every command is `npm run <name>`, and tickets can be written as `ENG-118` or `eng-118`.

**Three commands are yours, not your agent's:** `unlock`, `hidden-tests` and `skill-eval:hidden`. Claude Code is blocked from running them, so when a step needs one, run it yourself: in Claude with `!` in front, or in your own terminal. Run `skill-eval:hidden` in your own terminal only, because what you run with `!` lands in your agent's context.

| Command | What it does | Module |
| --- | --- | --- |
| `npm run preflight` | Checks your machine is ready (`npm run preflight skip-eval` for a quick rerun) | Setup |
| `npm test` | The app's tests | Any |
| `npm run ci` | The checks every commit and push must pass | Any |
| `npm run scenario <name>` | Replays a realistic run into `var/<name>/` (`npm run scenario list` shows them) | Any |
| `npm run hidden-tests <ticket>` | Checks your build against the trainers' hidden tests. Run it yourself (`!` or your own terminal); your agent can't | 1 |
| `npm run unlock module-2-1` | Hands out module 2's new requirements when the trainer says so (`module-2-2` for the next round). Run it yourself; your agent can't | 2 |
| `npm run skill-eval [ticket]` | Runs the spec skill's eval, on every ticket or just one | 2 |
| `npm run skill-eval:hidden` | The trainers' hidden tests for the skill. Run it in your own terminal, not with `!` | 2 |

## Exercises

| Module | Folder |
| --- | --- |
| 1. Specs | [`lab/module-1-specs`](lab/module-1-specs/README.md) |
| 2. Skills: grow the spec skills, prove it with evals | [`lab/module-2-spec-skill`](lab/module-2-spec-skill/README.md) |
| 3. Agent proof | [`lab/module-3-agent-proof`](lab/module-3-agent-proof/README.md) |
