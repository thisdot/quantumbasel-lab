---
name: intent-writing
description: Use when turning a ticket or request into an intent, before any spec. Use when someone asks to write or draft an intent.
---

Write the intent to `intent/<id>/intent.md` with these sections: **Problem**, **Proposed outcome**, **Affected users and systems**, **Constraints**, **Open questions**. Say what and why, not how.

- Start from the requester's words. Quote them at the top.
- Find the context yourself: related tickets in `tickets/`, what production shows in `ops/`, and `docs/`. Link what you used.
- Name a success signal: how would the requester tell it worked?
- Running unattended (nobody to ask): answer each open question from the repo if you can, and say where the answer came from. What the repo can't answer stays an open question for the spec.
