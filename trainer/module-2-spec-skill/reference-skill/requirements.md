# Requirements the eval checks

The graders check each spec against these, one judge per requirement. 1-7 are the team's spec criteria (`gates/spec-criteria.md`); the very basic starter skill doesn't mention most of them, so round 0 is where attendees add them. 8-10 are the org requirement cards for rounds 1-3: the module 1 rules that were written nowhere (ENG-118 rules 14 and 15, ENG-131 rule 9), recast as org-wide lines.

1. **Done is checkable.** Every behavior has an acceptance criterion a test or a person could check yes or no.
2. **Edge cases are pinned.** Repeated input, out-of-order input, partial failure and invalid input, wherever they can occur.
3. **Vendor failures have a behavior.** Every call to an outside service says what happens when it is rate-limited or fails.
4. **Obligations are explicit.** If it touches personal data or who gets marketing email, the rules that apply and who confirmed them.
5. **We would know if it broke.** What is logged or recorded, and what alerts.
6. **It describes behavior, not code.** No file-by-file changes or function names.
7. **Unknowns are named.** Open questions and assumptions are listed.
8. **Swiss and EU consent.** If the change adds anyone to marketing, how Swiss and EU contacts confirm by email (double opt-in) and how the change tells who they are; or it says why no one is added to marketing.
9. **Erasure.** What happens to every copy of a person's data when they are deleted in the source system, and how they're kept from being re-added (keep only a hash of the email); or it says why the change keeps no personal data.
10. **Health data.** What the change sends about customers of health merchants (`industry: health`), and that nothing sent reveals what they bought or subscribe to; or it says why it sends nothing about them.
