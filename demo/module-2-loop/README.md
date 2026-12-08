# Module 2 lecture demo: the test-first loop, once

Shown in the module 2 lecture, before the exercise (about 5 minutes). Attendees see the loop they're about to run: a business situation arrives, Claude turns it into a grader, the trainer reviews it, the eval runs red, Claude changes the spec skill, the eval runs green.

Trainer material. Attendees' Claude can't read this folder (deny rule on `demo/**` in `.claude/settings.json`).

The requirement is **rollout and rollback**, which isn't one of the three exercise cards, so nothing is spoiled. It runs on one ticket (ENG-131) to keep it short.

## Run it

```bash
bash demo/module-2-loop/run.sh
```

Live, about 6–8 minutes: two `claude -p` sessions and two eval runs on one ticket. Press Enter between steps. It needs Claude Code signed in (subscription, `ANTHROPIC_API_KEY` unset) and works in a throwaway worktree under `~/qb-m2demo/<time>`; nothing is pushed. It prints the time of each step at the end, and the clean-up command. Every run differs; if the grader Claude writes is weak, that's a good moment for step 3.

The demo edits a copy of the lab's skills in `skills/` at the top of the worktree, the way a shared plugin repo holds them, because Claude Code won't let an unattended session edit `.claude/`. In the worktree, the repo's `.claude-plugin/plugin.json` is trimmed so the eval tests that copy instead of `.claude/skills/`. The script prepares the eval (a copy of the lab's eval, on ENG-131 only, with its requirement graders cleared) so Claude only writes the grader.

## On stage

1. **The situation (30 s).** Read it aloud. "This is how requirements reach you: a story, not a rule. What does it mean for every spec from now on?"
2. **Claude writes the grader (1 min).** Test first: no skill change yet. It writes one grader for the situation into a prepared case.
3. **Review the grader (1 min).** The human's job. Ask: does it check what the situation needs? Would a spec that ignores it fail? Would a spec that covers it pass?
4. **Red (1 min).** The starter skill doesn't know it, so the spec misses it.
5. **Claude changes the skill (1 min).** Point at what changed and where: one org-wide line, nothing about this ticket.
6. **Green (30 s).** Same grader, changed skill. "That's the loop you'll run next, with your own agent doing the writing and you steering."

## Files

| Path | What |
| --- | --- |
| `situation.md` | The on-call engineer's situation |
| `prompts/` | The two `claude -p` prompts: write the grader, change the skill |
| `run.sh` | The demo |
| `lib/` | Progress display (`fmt.mjs`, `stamp.mjs`, `ui.sh`) |
