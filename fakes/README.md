# fakes

Stand-ins for Stripe and Mailchimp, so the lab runs in one process with no network and no API keys.

**This is not part of the app.** Treat it like a vendor's service: you see its API, not its code.

- What you can call is in `src/lab-interfaces.ts` (test and scenario controls) and `src/stripe/types.ts` / `src/mailchimp/types.ts` (the API).
- How the APIs behave is in `docs/vendors/`.
- Claude Code is denied reading or editing this folder (`.claude/settings.json`).
- `npm run ci`, and so every commit and push, fails if anything in this folder changes. The trainers run their own checks against an untouched copy.
