---
name: spec-writing
description: Use when writing or drafting a spec for a ticket or feature.
---

Read `intent/<ticket>/intent.md` if it exists, the ticket and the files it links. Name the constraints that apply, then write the requirements, the design and the acceptance criteria to `intent/<ticket>/spec.md`. Flag any concerns or open questions at the end.

Keep the spec under 8,000 characters, about 60 lines. Cut words, not coverage: bullets of one short sentence, one per requirement or acceptance criterion; don't restate the ticket or the vendor docs, or add background; no implementation detail. After writing, check the length and trim words, not coverage, until it's under 8,000.
