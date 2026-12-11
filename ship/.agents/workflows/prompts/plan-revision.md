<!--
The <revision_context> of a gsd-plan revision (upstream plan-phase step 12 and references/revision-loop.md). Variables: plans (the
files to revise), issues (JSON), iteration, max, count (the blockers and warnings this check found).
-->
<revision_context>
Existing plans: {{plans}}
Checker issues (JSON): {{issues}}
</revision_context>

<instructions>
`required_property` + evidence + severity BIND. `fix_hint` is ONE non-binding example route: a smaller or different mechanism reaching the same property resolves it; say which. Satisfy the required_property of every blocker; address every warning or explain why it is acceptable. Re-check CONTEXT.md's locked decisions, the owner's decisions and existing plan constraints BEFORE editing; if a hint would contradict one, or the property is unreachable without breaking one, return REVISION_CONFLICT with the conflict and the alternatives rather than applying or working around it, having addressed every issue that does not conflict. Full contract: `.agents/gsd/upstream/gsd-core/references/planner-revision.md`.

Do NOT replan from scratch unless fundamental. Preserve all content the checker did not flag. Answer every issue with one `changes` entry {issue, change}. This is revision iteration {{iteration}} of max {{max}}; this check found {{count}} issues: the next check must find fewer or the loop stops.
</instructions>
