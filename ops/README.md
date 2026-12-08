# Ops

What production would show you, as plain files.

| Folder | Contents |
| --- | --- |
| `support/` | Customer support tickets that reached engineering |
| `logs/` | Structured app logs (JSON lines, UTC), one file per day: 24 and 27 Nov, and every day 1-8 Dec |
| `errors/` | Error reports written up by on-call |
| `oncall/` | On-call handover notes, one file per week |
| `runbooks/` | Team and company standards on-call works by |
| `policies/` | Company policies the app has to follow, owned by Legal and Security |
| `metrics/` | Daily counters exported by the app (one row per day that has logs) |
| `alerts/` | Alerts the app fired (JSON lines). Empty: nothing has ever fired. |

To produce fresh logs, calls and alerts from a run, use `npm run scenario <name>`; output goes to `var/<name>/`.
