# Reference: what the three cards add to the spec-writing skill

Attendees write their own wording. This is one lean version, appended to the starter `.claude/skills/spec-writing/SKILL.md`:

```markdown

Every spec also covers:

- **Swiss and EU consent.** Anyone added to marketing from Switzerland or the EU confirms by email (double opt-in). Say how the change tells who they are.
- **Erasure.** A person deleted in the source system is erased from every copy we keep; keep only a hash of the email so they're never re-added.
- **Health data.** For health merchants (`industry: health`), send nothing that reveals what a customer bought or subscribes to.

Cover all three in every spec. Where one doesn't apply to the change, say so and why; an open question doesn't settle it.
```
