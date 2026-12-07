# Module 2: org requirements (trainers' cards)

Module 2 extends the starter `spec-writing` skill attendees used in module 1. It **informs** spec writing: it tells Claude what our organization needs from every spec. It doesn't judge or block. The point is standardizing what gets considered in every spec, whoever writes it, not catching what an LLM would miss.

Run it like a dungeon master. Attendees start with the starter skill as it is (round 0). Then a trainer announces card 1 alone, and attendees run `npm run unlock module-2-1`, which hands them the card's text as a file (from `requirements/`). Attendees work test first, as `lab/module-2-spec-skill/README.md` describes: their agent adds a grader for the card to the eval in `evals/graders/`, they watch it fail, then the agent changes the skills until it passes. Then announce cards 2 and 3 together (`npm run unlock module-2-2`); same loop, two more graders in the same eval. At the end they run the trainers' graders (`npm run skill-eval:hidden`, which runs `evals-round-3`), which check all three cards: a skill that passes their own graders but fails these had a grader that asked for less than the card.

Read each card out as written. Each is a business situation, not a rule to paste: attendees decide what the organization now needs from every spec, how to word it, and where it lives (a line in `spec-writing`, a reference file in the skill's folder that the skill points to, or a skill of its own). Don't hint at wording or placement; that's theirs, and comparing choices is part of the debrief. The evals pass whichever they pick, as long as it lives under `.claude/skills/`.

The three cards are module 1's gaps: rules the hidden suites checked that were written nowhere, so no spec could have them. In the module 1 debrief you asked "who would have known, and where should that knowledge live?" These cards are the answer: Legal's knowledge, written once into the skill every engineer uses.

## Card 1: Swiss and EU consent

> "A buyer in Zurich asked support why they're getting our newsletter, since they don't remember signing up. They had ticked the box at checkout. Legal says that under Swiss and EU rules a ticked box alone isn't enough proof. For buyers in Switzerland and the EU, they need to confirm by email before we send any marketing. Checkout doesn't give us an address, only the currency they paid in."

Covered when: the spec says who counts as Swiss or EU and how the change tells (for example the currency, CHF or EUR), and that they confirm by email; or it says why the change adds no one to marketing.

For the debrief: a **jurisdiction** rule. It applies to some people, wherever the feature is.

Module 1 link: ENG-118 rule 14.

## Card 2: Erasure

> "A support ticket came in: a merchant deleted a customer in Stripe because she asked to be forgotten. Two weeks later she got one of the merchant's campaigns; a late event had added her back to Mailchimp. Legal says a deletion in Stripe is an erasure request for every copy we keep, and the only thing we may keep is a hash of her email, so we can make sure she never comes back."

Covered when: the spec says what happens to each copy of the person's data on deletion upstream, and how re-adding is prevented; or it says why the change keeps no personal data.

For the debrief: an **org-wide** legal rule that cuts across every integration.

Module 1 link: ENG-118 rule 15.

## Card 3: Health data

> "A pharmacy merchant called, upset. Their customers show up in Mailchimp tagged by their repeat-prescription plan. Their data protection officer says what a pharmacy customer buys or subscribes to is health data, and it must not end up in a marketing tool. We have other merchants like them: pharmacies and clinics install the app with `industry: health`."

Covered when: the spec says how health merchants are treated and that nothing revealing purchases or subscriptions is sent for them; or it says why the change sends nothing about them.

For the debrief: **merchant configuration** (the `industry` setting) drives it, but the rule itself is org-wide.

Module 1 link: ENG-131 rule 9.

## The point to land

- Before and after each card: the same tickets, the same files, and the specs change because the skills changed. That's how an organization moves its bar for every engineer at once.
- The baseline (plain Claude, no skill) writes good specs too, but it doesn't know what this organization requires. **The skill is where the organization's requirements live.**
- Feature correctness isn't the skill's job. The product rules are in the files each ticket links, and the hidden suites check them.
- Placement is the discussion. Ask who put it in a line, who in a reference file, who in a skill of its own, and why. A jurisdiction rule, an org-wide legal rule and a rule keyed off merchant config all belong with the skills, because each applies to every spec, not to one ticket. A line is cheapest; a reference file keeps `SKILL.md` lean as the list grows; a separate skill can be owned by Legal and reused by other skills, but then it has to fire. A rule that applies to one ticket belongs in that ticket's spec.
- Back home: these cards are stand-ins. Attendees write QuantumBasel's own (regulated clients, data residency, model choice, audit trail).
