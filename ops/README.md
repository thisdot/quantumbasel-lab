# Ops

What production would show you, as plain files.

| Folder | Contents |
| --- | --- |
| `support/` | Customer support tickets that reached engineering |
| `logs/` | Structured app logs (JSON lines), one file per day |
| `errors/` | Error reports written up by on-call |
| `runbooks/` | Team and company standards on-call works by |
| `policies/` | Company policies the app has to follow, owned by Legal and Security |
| `metrics/` | Daily counters exported by the app |
| `alerts/` | Alerts the app fired (JSON lines). Empty: nothing has ever fired. |

To produce fresh logs, calls and alerts from a run, use `npm run scenario -- <name>`; output goes to `var/<name>/`.
