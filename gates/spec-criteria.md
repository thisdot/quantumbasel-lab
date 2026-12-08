# Spec criteria

A spec is ready for an unattended build when someone who wasn't in the room could build it and prove it is done, without asking the author anything.

Judge each criterion as **pass**, **fail** or **unsure**, and quote the part of the spec that decides it. Missing is a fail. Unsure blocks approval just like fail.

1. **Done is checkable.** Every requirement has an acceptance criterion that a test or a person could check with a yes or no. "Fast", "reliable" and "handled properly" are not checkable.
2. **Edge cases are pinned.** The spec states what happens with repeated input, out-of-order input, partial failure and invalid input wherever they can occur. Stripe webhooks can repeat and arrive out of order.
3. **Vendor failures have a behavior.** For every call to Stripe or Mailchimp, the spec says what happens when it is rate-limited (429) or fails, and nothing depends on a failure being noticed by luck.
4. **Obligations are explicit.** If the change touches personal data or who receives marketing email, the spec states the legal and contractual rules that apply, and who confirmed them.
5. **We would know if it broke.** The spec says how a failure shows up in production: what is logged or recorded, and what alerts.
6. **It describes behavior, not code.** The spec says what the system must do. File-by-file changes and function names belong in the plan.
7. **Unknowns are named.** Open questions and assumptions are listed, not hidden in confident wording.
