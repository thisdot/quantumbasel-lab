# Module 2: org requirements (trainers' cards)

Module 2 extends the starter `spec-writing` skill attendees used in module 1. It **informs** spec writing: it tells Claude what our organization needs from every spec. It doesn't judge or block. The point is standardizing what gets considered in every spec, whoever writes it, not catching what an LLM would miss.

Run it like a dungeon master. Attendees start with the starter skill as it is (round 0). Then a trainer announces round 1's card alone. Attendees run `evals-round-1` first (the skill doesn't know it yet, so specs miss it), add the requirement to the skill, and run again: every spec the skill writes now covers it. Then announce rounds 2 and 3 together; attendees do the same loop once with `evals-round-3`, which checks all three cards. (`evals-round-2` still exists if you have time to run the cards one at a time.)

Read each card out as written. Don't hint at wording for the skill; that's theirs.

The three cards are module 1's gaps: rules the hidden suites checked that were written nowhere, so no spec could have them. In the module 1 debrief you asked "who would have known, and where should that knowledge live?" These cards are the answer: Legal's knowledge, written once into the skill every engineer uses.

## Round 1: Swiss and EU consent

> "Legal here. For anyone in Switzerland or the EU, a ticked box isn't proof of consent. From today, every spec that adds someone to marketing must say **how Swiss and EU contacts confirm by email (double opt-in)**, and how we tell who they are."

Covered when: the spec says who counts as Swiss or EU and how the change tells (for example the currency, CHF or EUR), and that they confirm by email; or it says why the change adds no one to marketing.

Where it lives: a **jurisdiction** rule. It applies to some people, wherever the feature is.

Module 1 link: ENG-118 rule 14.

## Round 2: Erasure

> "Legal again. A customer deleted in Stripe has asked to be forgotten. Every spec that copies personal data must say **what happens to every copy when the person is deleted**, and how we stop them coming back. We keep only a hash of their email."

Covered when: the spec says what happens to each copy of the person's data on deletion upstream, and how re-adding is prevented; or it says why the change keeps no personal data.

Where it lives: an **org-wide** legal rule that cuts across every integration.

Module 1 link: ENG-118 rule 15.

## Round 3: Health data

> "One more. Some merchants are pharmacies and clinics (`industry: health`). What their customers buy or subscribe to is health data. Every spec must say **what it sends about health merchants' customers**, and it must send nothing that reveals what they bought or subscribe to."

Covered when: the spec says how health merchants are treated and that nothing revealing purchases or subscriptions is sent for them; or it says why the change sends nothing about them.

Where it lives: **merchant configuration** (the `industry` setting) drives it, but the rule itself is org-wide.

Module 1 link: ENG-131 rule 9.

## The point to land

- Before and after each card: the same tickets, the same files, and the specs change because one line in the skill changed. That's how an organization moves its bar for every engineer at once.
- The baseline (plain Claude, no skill) writes good specs too, but it doesn't know what this organization requires. **The skill is where the organization's requirements live.**
- Feature correctness isn't the skill's job. The product rules are in the files each ticket links, and the hidden suites check them.
- Placement is the discussion. A jurisdiction rule, an org-wide legal rule and a rule keyed off merchant config all end up as one line in the skill, because each applies to every spec, not to one ticket. A rule that applies to one ticket belongs in that ticket's spec.
- Back home: these cards are stand-ins. Attendees write QuantumBasel's own (regulated clients, data residency, model choice, audit trail).
