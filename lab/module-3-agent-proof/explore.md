# Explore: drive the lab one step at a time

Reference build for [`intent/m3-explore/`](../../intent/m3-explore/intent.md): a command line that lets an agent (or you) take one step in the lab, look at what happened, and choose the next, plus an exploratory-testing skill that steers it and evals for that skill.

| Path | What |
| --- | --- |
| `src/explore/` | The `npm run explore` command. Not part of the app: it drives `createLabEnvironment()` and only what `src/lab-interfaces.ts` exposes. |
| `.claude/skills/exploratory-testing/SKILL.md` | Where bugs hide in this product, what to check after each step, when to stop, and that a find counts only with a failing test. |
| `lab/module-3-agent-proof/evals-explore/` | The skill's evals, in the module 2 style: one whole exploration graded on its result, plus trigger cases. |
| `test/explore.test.ts` | Tests for the command itself (run by `npm run ci`). |

## Try it

```bash
npm run -s explore -- start --rate-limit 60
npm run -s explore -- trigger checkout.session.completed --email anna@example.ch --promotions opt_out
npm run -s explore -- advance 2m
npm run -s explore -- mailchimp fail --count 1 --status 429
npm run -s explore -- trigger customer.created --email bob@example.ch
npm run -s explore -- advance 5m
npm run -s explore -- member --email bob@example.ch
npm run -s explore -- report
```

Each step prints what it caused: the Stripe events sent, every Mailchimp request with its status, log lines by message (warnings in full), alerts, emails sent, and every member it touched as they are now. `npm run -s explore -- help` lists every command and flag. Add `--json` to any command for one JSON object on stdout (`-s` keeps npm's banner out of it).

Exit codes, for scripts and the module 3 workflow: `0` done; `1` the step raised an error (it is still recorded), a `find --test` test passed or ran nothing, or `replay --expect-same` saw a difference; `2` the command was wrong, or another command is running on the same session, and nothing changed. Run steps one at a time per session; use separate `--session` names to work in parallel.

## How it answers the intent's open questions

- **One long-running process, or state saved between commands?** Saved between short commands, without a server. A session is its list of steps in `var/explore/<session>/session.json`. Every command starts a fresh lab and replays those steps, then does its own work. The lab is deterministic (fake clock, sequential ids), so the replay lands in the same state every time; a 40-step session replays in well under a second. `start` and `reset` return to a known start.
- **Which verbs on day one?** `trigger` for Stripe event types (customers, Checkout with or without consent, subscriptions, renewals, declines, cancellations, pauses, noise), `redeliver`, `hold-webhooks` and `release-webhooks [--reverse]`, `advance`, `mailchimp fail | outage | recover | unsubscribe | confirm-opt-in | send-campaign`, `workflow add-tags`; and to look: `state`, `member`, `events`, `calls`, `logs`, `alerts`, `emails`, `history`.
- **Where do records go?** `var/explore/<session>/` like scenarios (`session.json`, `record.md`, `app.log.jsonl`, `mailchimp.calls.jsonl`, `alerts.jsonl`). `report --output intent/<ticket>/exploration.md` copies the record next to the intent for the PR.
- **What does an eval grade?** Both the result and the trigger. `explore-rate-limits` explores the lab as it ships (which drops events that hit a 429) and grades that the skill fired, the lab was driven with a Mailchimp failure, a test file was written, the record holds a find with a failing test, `src/` was left alone, and (one LLM judge) that the dropped event is a named find. Three trigger cases check it fires on "try to break it" and stays quiet for a spec or a docs question.
- **Replay a recorded session?** `replay` rebuilds it against the current code and names each step whose result differs from the recording, with what changed (for example `member coffee bob@example.ch: not in Mailchimp -> subscribed`). That shows a find again, or shows a fix.

## Deterministic first

What a command or exit code can decide, the tool decides, so the skill only covers what no tool can:

- `find --test <file>` runs the test and records the find only if it fails now. Without `--test` a find is recorded as a lead.
- Each step's observation is computed, not summarized by a model, and `replay` compares observations exactly.
- The skill tells the agent to propose a test, type or lint check when a find is a mistake a tool could catch every time.

## Run the evals

```bash
npm run explore-eval
```

It prints the plain `claude plugin eval` line it runs. The exploration case grants `Bash`, `Write` and `Edit` (Bash runs in Claude Code's sandbox, writes confined to the run's workspace) and takes several minutes; its `setup.sh` copies the lab without `trainer/`, `demo/` or git history, plus `node_modules`. For trigger cases only, add `-- --case '*trigger*' --ablation none`.

### Results so far (Dec 8, one run each, on a Mac)

- Trigger cases 3/3.
- `explore-rate-limits`: 1.00 with the skill and 1.00 without it. Both arms used the explore commands, found the dropped 429 and recorded it with a failing test. With the skill, the record also listed the outcomes it checked with their sources, more finds (10, 6 with failing tests) and what it didn't try. The graders don't score those differences yet, so this case shows the tool works, not what the skill adds. A case where the bug is harder to stumble on, or graders on the outcomes-with-sources and "not tried" parts, would show it.
- Runs wrote files through Bash rather than Write, so `src-not-changed-by-bash` checks shell commands that write into `src/`.

