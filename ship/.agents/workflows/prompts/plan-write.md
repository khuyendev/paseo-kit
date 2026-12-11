<!--
Upstream plan-phase step 8: the one planner of the phase (session planner) writes every PLAN file of the phase. Contract:
`ph gsd verify plan-structure` checks each plan; the reply is PLANNER_SCHEMA. Variables: context, specless, phase, phaseDir, nn,
first (the first plan number), existing (the plans on disk to revise and add to, or empty for a fresh phase), policy,
returnNote, digest.
-->
{{context}}

{{specless}}

Plan phase {{phase}}: write every PLAN file the phase needs as {{phaseDir}}/{{nn}}-<MM>-PLAN.md, numbered from {{nn}}-{{first}}, with frontmatter wave, depends_on, owns, files_modified, requirements, autonomous and must_haves. Assign waves for parallel execution: plans of one wave never share an owned path.

The phase already has these plans: {{existing}}. Keep them and revise them in place for the current inputs (CONTEXT, the owner's decisions, the research); add a plan only where the inputs need work no plan covers, numbered after the highest existing plan.

Each plan's `owns` is its own write set: every path its tasks change. Threat ids `T-{{phase}}-NN` are unique within the phase: number new threat registers after the highest one already in use.

{{policy}}

{{returnNote}}

{{digest}}
