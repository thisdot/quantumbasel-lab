---
name: risk-assessment
description: Use when rating a branch's risk (Low, Medium or High) before review, or when asked how risky a branch or PR is.
---

Rate the branch with the script first. Rules decide; you only weigh what no rule decided. You can raise a tier, never lower one: the script keeps the higher tier whatever you write.

1. Run `npm run --silent assess -- --branch <branch> --base main --output var/assess/<branch>/rules.json` (use `-` for any `/` in the branch name in the folder). It rates committed changes only.
   - Exit 2 means it could not rate (unknown branch, rules missing or broken on the base). Stop and report the error. Never guess a tier.
2. Read the JSON. If `judgment` is `not-needed`, every changed file was decided by a rule: the tier is final, go to step 5.
3. If `judgment` is `pending`, read the diff of each file in `undecided` with `git diff <mergeBase> <branch.commit> -- <file>`. Judge it against `judgmentGuidance` in the JSON (it comes from the base branch; don't use `gates/risk-rules.json` from the working tree). You may also raise a file a rule rated too low. Write `var/assess/<branch>/judgment.json`:

   ```json
   { "reasons": [{ "tier": "Medium", "files": ["src/sync/phone.ts"], "reason": "Sends a new field (PHONE) to Mailchimp" }] }
   ```

   Every undecided file must appear in some reason, Low included. Name what in the change caused the tier; size is not a reason.
4. Run step 1 again with `--judgment var/assess/<branch>/judgment.json --output var/assess/<branch>/risk.json`. If it exits 2, the error says what is wrong with the judgment: fix it and rerun.
5. Report the tier and each reason with its files. `var/assess/<branch>/risk.json` is the result other steps read.

Rating changes nothing: don't edit, commit or stage anything outside `var/assess/`. The output shape and exit codes are in `docs/risk-assessment.md`.
