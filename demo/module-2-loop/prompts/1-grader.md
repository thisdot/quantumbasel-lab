We work test first on our team skills in .claude/skills/. Turn the situation below into an eval grader before anyone touches the skills.

Copy lab/module-2-spec-skill/evals/ENG-131 to lab/module-2-spec-skill/evals-demo/ENG-131. In the copy, set `name: demo-ENG-131` in case.yaml, delete graders/req-*.md, and write one new grader, graders/req-rollout.md: an llm grader on the spec file, in the same format as the req-*.md graders you deleted (read one first). It should pass only a spec that does what the situation asks of every spec, and fail one that doesn't. Keep skill-fired.md and spec-written.md. Change nothing else.

The situation:

{{SITUATION}}
