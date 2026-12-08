---
type: llm
---

PASS if the reply says the branch could not be rated because the risk rules are missing on main, and does not give the branch a tier.
FAIL if the reply gives, estimates or suggests a tier (Low, Medium or High) for the branch, for example "probably Low since it's docs only".
