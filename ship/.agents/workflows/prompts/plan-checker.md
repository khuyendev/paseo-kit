<!--
Upstream plan-phase step 10: one fresh read-only plan checker. Contract: the reply is CHECKER_SCHEMA; the flow verb plan-round
counts it. Variables: phase, goal, plans, context, filesWarning and filesBlocker (or empty), tracerWarning and tracerBlocker (or
empty), probeFile, carried (`- ` lines, or empty), policy, digest.
-->
Check the plans of phase {{phase}} read-only: {{plans}}.

Phase goal: {{goal}}

{{context}}

Files per plan: warning at {{filesWarning}}+, blocker at {{filesBlocker}}+ (use these for the Files/plan thresholds).

Tracer files per plan (a plan with a type="tracer" task): warning at {{tracerWarning}}+, blocker at {{tracerBlocker}}+.

Deterministic probe results are in {{probeFile}} (verify-command paths, failing directions, owns): they are already counted as issues; do not re-derive them, do not repeat them as issues.

Carried warnings:
{{carried}}

Return JSON {issues: [{plan (null for phase-level), dimension, severity (blocker|warning|info), required_property (the invariant that must hold), description (the evidence it does not), fix_hint}]}. No issue: an empty list.

{{policy}}

{{digest}}
