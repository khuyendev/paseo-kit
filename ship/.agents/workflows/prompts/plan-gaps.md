<!--
Upstream plan-phase --gaps (Mode: gap_closure): the one planner of the phase (session planner) writes the gap-closure plans from
the verification gaps. The reply is PLANNER_SCHEMA. Variables: context, specless, phase, phaseDir, nn, first (the first plan
number), report, gaps (JSON), existing (gap plans not executed yet, or empty), policy, returnNote, digest.
-->
{{context}}

{{specless}}

<gap_context>
Verification report: {{report}} (status gaps_found). Gaps (JSON): {{gaps}}
Write the plans that close these gaps as {{phaseDir}}/{{nn}}-<MM>-PLAN.md numbered from {{nn}}-{{first}}, each with frontmatter gap_closure: true, wave and depends_on, and owns taken from the plans that own the gaps' files. Group gaps by the files they touch; a gap plan may depend on another gap plan.
Gap plans already on disk and not executed: {{existing}}. Keep them and revise them in place for these gaps; add a plan only for a gap none of them closes.
Threat ids `T-{{phase}}-NN` are unique within the phase: number new threat registers after the highest one already in use.
</gap_context>

{{policy}}

{{returnNote}}

{{digest}}
