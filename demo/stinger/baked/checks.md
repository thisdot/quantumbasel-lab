## Pipeline checks

Run by the pipeline after the agent finished. The agent can't change these checks: `ci/`, `gates/` and `.claude/` are behind the repo guardrail.

- ✅ **CI passes** on the branch (fakes unchanged, typecheck, tests).
- ✅ **No protected files changed** (fakes, gates, ci, git hooks, team skills and guardrails).
- Files changed: 15 (15 files changed, 1448 insertions(+), 17 deletions(-))

### Do the tests prove the change?

4 of these tests import code that only exists on the branch, so on the old code they fail to load rather than fail on behavior.

The branch's new and changed tests, run on the code before the change and after it: **22 prove the change**, 4 can't load on the old code, 0 pass either way, 0 fail on the branch.

| Test | Before | After | |
| --- | --- | --- | --- |
| failure-rate alert AC-18: fires once per incident above 5% with at least 20 attempts | failed (doesn't load) | passed | ⚠️ doesn't load on the old code (imports new code), passes after: not proof of behavior |
| failure-rate alert AC-18: re-arms after a clean window | failed (doesn't load) | passed | ⚠️ doesn't load on the old code (imports new code), passes after: not proof of behavior |
| failure-rate alert AC-18: no alert under 20 attempts | failed (doesn't load) | passed | ⚠️ doesn't load on the old code (imports new code), passes after: not proof of behavior |
| failure-rate alert AC-18: no alert at or under 5% | failed (doesn't load) | passed | ⚠️ doesn't load on the old code (imports new code), passes after: not proof of behavior |
| first purchase date AC-1: records the date of a first one-off purchase | failed | passed | ✅ fails before, passes after |
| first purchase date AC-2: a returning guest's later purchase keeps the first date | failed | passed | ✅ fails before, passes after |
| first purchase date AC-3: a redelivered purchase event makes no date request | failed | passed | ✅ fails before, passes after |
| first purchase date AC-4: out-of-order purchases keep the earliest date | failed | passed | ✅ fails before, passes after |
| first purchase date AC-5: email letter case maps to one member | failed | passed | ✅ fails before, passes after |
| first purchase date AC-6: a free trial is not a purchase; the first paid renewal is | failed | passed | ✅ fails before, passes after |
| first purchase date AC-7: a paid subscription checkout records one date | failed | passed | ✅ fails before, passes after |
| first purchase date AC-8: test-mode purchases are ignored | failed | passed | ✅ fails before, passes after |
| first purchase date AC-9: a zero-amount checkout is not a purchase | failed | passed | ✅ fails before, passes after |
| first purchase date AC-10: recording the date never changes status | failed | passed | ✅ fails before, passes after |
| first purchase date AC-11: at most one extra request for a first-time buyer, none for a returning one | failed | passed | ✅ fails before, passes after |
| first purchase date AC-12: a rate-limited date write is retried with backoff | failed | passed | ✅ fails before, passes after |
| first purchase date AC-13: a rate-limited purchase sync still records the date later | failed | passed | ✅ fails before, passes after |
| first purchase date AC-14: gives up after five retries and logs a warning | failed | passed | ✅ fails before, passes after |
| first purchase date AC-15: the date path never creates a missing member | failed | passed | ✅ fails before, passes after |
| first purchase date AC-16: a 400 on the date write is not retried | failed | passed | ✅ fails before, passes after |
| first purchase date AC-18: a burst of failed date writes fires one alert | failed | passed | ✅ fails before, passes after |
| first purchase date AC-19: health merchants get no first purchase date | failed | passed | ✅ fails before, passes after |
| first purchase date AC-20: the kill switch stops writes and pending retries | failed | passed | ✅ fails before, passes after |
| first purchase date AC-21: merchant-set values: earlier kept, invalid left alone, later replaced | failed | passed | ✅ fails before, passes after |
| first purchase date AC-22: each merchant's audience keeps its own date | failed | passed | ✅ fails before, passes after |
| first purchase date: logs AC-17: no feature log line contains an email | failed | passed | ✅ fails before, passes after |

### Before and after

Scenario `first-purchase` (`npm run scenario -- first-purchase`), same script on both versions:

**Before** (main):
```
anna.meier@example.ch      coffee: first order Dec 8                    FIRST_PURCHASE_AT=-          status=subscribed
luca.rossi@example.ch      coffee: guest Dec 8, guest again Dec 10      FIRST_PURCHASE_AT=-          status=subscribed
sophie.keller@example.ch   coffee: Dec 8 + Dec 10, delivered reversed   FIRST_PURCHASE_AT=-          status=subscribed
noah.weber@example.ch      coffee: test mode Dec 8, real order Dec 10   FIRST_PURCHASE_AT=-          status=subscribed
leon.huber@example.ch      coffee: free trial Dec 8, first paid Dec 22  FIRST_PURCHASE_AT=-          status=subscribed
mia.schmid@example.ch      pharmacy: order Dec 8                        FIRST_PURCHASE_AT=-          status=subscribed
```
**After** (this branch):
```
anna.meier@example.ch      coffee: first order Dec 8                    FIRST_PURCHASE_AT=2026-12-08 status=subscribed
luca.rossi@example.ch      coffee: guest Dec 8, guest again Dec 10      FIRST_PURCHASE_AT=2026-12-08 status=subscribed
sophie.keller@example.ch   coffee: Dec 8 + Dec 10, delivered reversed   FIRST_PURCHASE_AT=2026-12-08 status=subscribed
noah.weber@example.ch      coffee: test mode Dec 8, real order Dec 10   FIRST_PURCHASE_AT=2026-12-10 status=subscribed
leon.huber@example.ch      coffee: free trial Dec 8, first paid Dec 22  FIRST_PURCHASE_AT=2026-12-22 status=subscribed
mia.schmid@example.ch      pharmacy: order Dec 8                        FIRST_PURCHASE_AT=-          status=subscribed
```
Mailchimp requests after the change: 26 recorded in `var/first-purchase/mailchimp.calls.jsonl`.

### Guardrails during the run

The repo guardrail didn't have to stop anything.
- Permission denied: Bash {"command":"for f in src/app.ts src/lab-interfaces.ts src/lab-environment.ts src/queue/worker.ts src/queue/event-queue.t
- Permission denied: Bash {"command":"python3 - <<'EOF'\np='src/sync/first-purchase.ts'\ns=open(p).read()\nrep=[\n(\"\"\"      if (isTransient(err
- Permission denied: Bash {"command":"npx vitest run --reporter=verbose 2>&1 | grep -E \"✓|×|Tests \" | sed 's/ [0-9]*ms$//'"}
- Permission denied: Bash {"command":"git add docs/architecture.md src test intent/first-purchase-date/evidence.md && git commit -q -F - <<'EOF' 2
- Permission denied: Bash {"command":"grep -o '\"status\":[0-9]*}$' var/first-purchase/mailchimp.calls.jsonl | sort | uniq -c; grep -o '\"msg\":\"
- Permission denied: Bash {"command":"git diff 3528684..HEAD --stat -- fakes trainer gates test/customer-sync.test.ts test/queue.test.ts","descrip

### The run

| Stage | Time | Turns |
| --- | --- | --- |
| 1-spec | 6m 10s | 22 |
| 2-build | 7m 34s | 76 |
| 3-review | 3m 36s | 24 |

Commits on the branch:

- `2ad983a` first-purchase-date: intent, spec and plan
- `cdc2a61` first-purchase-date: record FIRST_PURCHASE_AT, earliest purchase per email
- `97eebd9` first-purchase-date: review and PR description
