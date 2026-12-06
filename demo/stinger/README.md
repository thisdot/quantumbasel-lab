# Stinger demo: one sentence in, a proven PR out

The closing demo of the training (end of day 2, about 5 minutes). It shows where the process ends up once it matures: a requester's one-line intent goes in, Claude Code runs with nobody watching, and what comes back is a change with its evidence. The human only reads the evidence, settles the decisions the agent left open, and merges.

Trainer material. Attendees' Claude can't read this folder (deny rule in `.claude/settings.json`). Its home is `trainer/stinger/`; the scripts work from either place.

## Two ways to run it

| | Command | Model calls | Time | Use it |
| --- | --- | --- | --- | --- |
| **Replay** (default on stage) | `bash demo/stinger/replay.sh` | none | ~80 s of agent work, plus Enter-paced checks, PR and talk | Always. Plays a recorded real run back with its real timestamps, then the checks and the PR. Works offline. |
| **Live** | `bash demo/stinger/run.sh` | 3 × `claude -p` | ~15–30 min | Start it at the day 2 opener, show the result at the end. Or never, and say the replay is a real run from Saturday. |

Re-record the replay any time with `bash demo/stinger/run.sh --bake` (it overwrites `baked/`; commit it).

Both need the repo's `npm install`. Live needs Claude Code signed in (subscription; no API key). Nothing is pushed; each live run works in its own git worktree under `~/qb-stinger/<time>/` on branch `stinger/<time>`.

## What happens in a live run

The intent (default; change it with `--intent "..." --id some-id`):

> Merchants want to find first-time buyers in Mailchimp: record the date of each person's first purchase.

It's not one of the exercise tickets, and it's small but has real edges: Webhooks repeat and arrive out of order, guests get a new Stripe customer for every purchase, Mailchimp rate-limits, and it adds personal data to the merchant's audience.

1. **Team setup.** The run copies `kit/.claude/` into the worktree and commits it: the matured team skills and the repo guardrails.
   - Skills: `intent-writing` and `spec-writing` (the module 1 starters, grown with the module 2 org requirements: data owner, retention, rollout, rollback; plus scope and "decisions for the reviewer" for unattended runs), `plan-writing`, `agent-proof` (module 3), `pr-evidence`.
   - Guardrails: deny rules in `.claude/settings.json`, and `.claude/hooks/guard.mjs`, which blocks edits to `fakes/`, `gates/`, `ci/`, `.githooks/`, `.claude/`, and blocks push, `--no-verify`, network commands and installs. Every block is logged and shows up in the checks.
2. **Three fresh `claude -p` sessions,** each knowing only what the files say (the playbook's chain: each stage reads the last one's approved file):
   - *Spec*: `intent.md`, `spec.md`, `plan.md` (prompt: `prompts/1-spec.md`).
   - *Build*: tests per acceptance criterion first, then code, a before/after scenario, `evidence.md` (`prompts/2-build.md`).
   - *Review*: a session that didn't write the code checks the evidence against the spec and writes `pr.md` with a verdict per criterion (`prompts/3-review.md`).
   - Permissions: `--permission-mode dontAsk --permission-prompts none` and an explicit tool list in `run.sh`. Anything not on the list is denied, never prompted.
3. **Checks the pipeline runs itself** (`lib/checks.sh`), because the agent's word isn't evidence: CI passes; no protected file changed; the new tests **fail on the code before the change and pass after** (revert check); the agent's scenario run on both versions, side by side; guardrail blocks and permission denials; time and turns per stage. No costs are shown (subscription).

## On stage (about 5 minutes)

1. **The sentence (30 s).** "This morning's spec exercise took you an hour. Here's the same chain once a team has matured: one sentence from a merchant-facing colleague." Read the intent aloud.
2. **The run (2–3 min).** `bash demo/stinger/replay.sh`. Press Enter between parts. Talk over it:
   - The skills firing (purple `skill` lines): that's module 2, the org's requirements arriving without anyone typing them.
   - Tests going red before green: module 3.
   - Any red `⛔ blocked` line: a guardrail doing its job, not a human watching.
   - Three separate sessions: the files carry everything, module 1.
3. **What the human reads (1–2 min).** The checks, then the PR. Point at: "fails before, passes after"; the before/after scenario lines; **Decisions for the reviewer** (that's the human's job now: judgment, not typing); **Follow-ups** (it found pre-existing problems and didn't fix them out of scope).
   For a nicer read, open `baked/docs/pr.md` in VS Code's Markdown preview (Cmd+Shift+V). `replay.sh --checkout` puts the recorded change on a local branch so you can show the diff.
4. **The map (30 s).** The last card maps each part to the module that taught it. Close: "None of this is a custom platform. It's Claude Code, skills, a settings file, a hook and a shell script. Your teams can build it from what you did these two days."

## What's live and what's recorded

- **Replay:** everything you see is from one real run, recorded with `run.sh --bake` (see `baked/run.json` for when and which Claude Code version). Playback compresses time; the timestamps shown are the real ones.
- **Live:** everything is real, and every run differs. It can take longer than planned or end with a `weak`/`missing` verdict; that's a fair outcome to show, but don't depend on it in the last five minutes. Start it at 9:00 on day 2 (`bash demo/stinger/run.sh`), leave the terminal running, and open the worktree it prints at the end of the day.

## Files

| Path | What |
| --- | --- |
| `run.sh` | Live run, optionally `--bake` |
| `replay.sh` | Stage performance from `baked/` |
| `kit/.claude/` | The matured team setup: five skills, settings with deny rules, the guard hook |
| `prompts/` | The three stage prompts (one line of instruction each; the skills carry the rest) |
| `lib/` | Progress display (`stamp.mjs`, `fmt.mjs`), replay player, pipeline checks |
| `baked/` | The recorded run: stage transcripts with timings, `checks.md`, `docs/` (intent, spec, plan, evidence, pr), `branch.patch`, scenario output |
