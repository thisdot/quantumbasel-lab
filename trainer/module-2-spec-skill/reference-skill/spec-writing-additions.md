# Reference: what a finished round 3 adds to the spec-writing skill

Attendees write their own wording. This is one lean version, appended to the starter `.claude/skills/spec-writing/SKILL.md`:

```markdown

Every spec also covers:

- **Acceptance criteria for every behavior**, each checkable yes or no.
- **Edge cases:** repeated, out-of-order, partial and invalid input. Webhooks repeat and arrive out of order.
- **Vendor failures:** what happens when an outside call is rate-limited or fails.
- **Obligations:** rules for personal data or marketing email, and who confirmed them.
- **How we'd know it broke:** what's logged and what alerts.
- **Behavior, not code.** No files or function names.
- **Swiss and EU consent.** Anyone added to marketing from Switzerland or the EU confirms by email (double opt-in). Say how the change tells who they are.
- **Erasure.** A person deleted in the source system is erased from every copy we keep; keep only a hash of the email so they're never re-added.
- **Health data.** For health merchants (`industry: health`), send nothing that reveals what a customer bought or subscribes to.

Cover the last three in every spec. Where one doesn't apply to the change, say so and why; an open question doesn't settle it.
```
