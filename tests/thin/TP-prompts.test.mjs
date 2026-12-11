// THIN.md stage 2 for gsd-plan (TP, kit feedback 87): every agent prompt of gsd-plan is rendered by the flow verb `plan-prompt`
// from the kit templates `.agents/workflows/prompts/plan-*.md`. The kinds are those of upstream plan-phase with one planner for
// the phase (owner 2026-12-11): the planner (standard or gap closure), its revision, its structure repair, and the checker.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { main } from "../../ship/.agents/workflows/lib/gsd-flow.mjs";
import { dropEmpty, planPrompt, PROMPT_KINDS } from "../../ship/.agents/workflows/lib/flow-plan.mjs";
import { kitHelpers } from "../../ship/.agents/harness/workflow/script.mjs";
import { KIT_DIR, SHIP_DIR, makeTempDir } from "../helpers/temp.mjs";

const { policyBlock, digestLine } = kitHelpers({ shell: null, agent: null });
const root = makeTempDir();

// The Dimension 8 note the verb renders from {skipped} or {path}.
const NOTE = {
  skipped: (why) => `Nyquist validation (checker Dimension 8): SKIPPED, ${why}. The checker reports "Dimension 8: SKIPPED (nyquist_validation disabled or not applicable)" and runs no check 8a-8e.`,
  path: (p) => `Nyquist validation (checker Dimension 8): applies; ${p} exists, so check 8e passes; run checks 8a-8d.`,
};
const BASE = { N: "1", nn: "01", phaseDir: ".planning/phases/01-core", phaseName: "Core", goal: "A working core", approvedResearch: ".planning/phases/01-core/01-RESEARCH.md", reqIds: ["R1", "R2"], instructions: ["CLAUDE.md"], stackSkill: ".claude/skills/stack/SKILL.md", tracer: true, reversibilityGates: true, granularity: "standard", planLimits: { tasks_per_plan: 3, plans_per_phase: 8, waves_per_phase: 4 } };
const CONTEXTS = [
  { ...BASE, validation: { path: ".planning/phases/01-core/01-VALIDATION.md" } },
  { ...BASE, phaseName: undefined, goal: undefined, approvedResearch: null, reqIds: [], instructions: [], stackSkill: null, tracer: false, reversibilityGates: false, validation: { skipped: "gsd.validation_strategy is off" } },
  { ...BASE, nn: "02.1", N: "2.1", phaseDir: ".planning/phases/02.1-hotfix", validation: { skipped: "no approved research in this run" } },
];
const noteOf = (ctx) => (ctx.validation?.skipped ? NOTE.skipped(ctx.validation.skipped) : NOTE.path(ctx.validation.path));
const ISSUE = { id: "open-1", plan: "01-01", dimension: "scope", required_property: "p", description: "d", fix_hint: "h", severity: "blocker", extra: 1 };
const CASES = {
  plan: [
    { mode: "standard", existing: [], nextNo: 1, gaps: [], key: "plans", digest: "p" },
    { mode: "standard", existing: ["01-01", "01-02"], nextNo: 3, gaps: [], key: "plans", digest: "p" },
    { mode: "gap_closure", existing: [], nextNo: 4, gaps: [{ id: "G1" }], key: "plans", digest: "p" },
    { mode: "gap_closure", existing: ["01-04"], nextNo: 5, gaps: [], key: "plans", digest: "none" },
  ],
  revise: [{ plans: ["01-01", "01-02"], issues: [ISSUE], iteration: 1, max: 3, key: "plans", digest: "p" }, { plans: [], issues: [], iteration: 2, max: 2, key: "plans", digest: "p" }],
  fix: [{ id: "01-01", errors: ["no <task>", { line: 3 }], key: "plans", digest: "p" }],
  checker: [
    { live: ["01-01", "01-02"], gapScoped: false, filesPerPlan: { warning: 8, blocker: 12 }, tracerExtraFiles: 2, probeFile: "p.json", carried: ["w1", "w2"], checked: "c" },
    { live: ["01-03"], gapScoped: true, filesPerPlan: null, tracerExtraFiles: 2, probeFile: "p.json", carried: [], checked: "none" },
  ],
};

test("TP every gsd-plan prompt kind renders from its template with the planning context, the policy and the digest", () => {
  assert.deepEqual([...PROMPT_KINDS].sort(), Object.keys(CASES).sort());
  let n = 0;
  for (const ctx of CONTEXTS) {
    for (const [kind, list] of Object.entries(CASES)) {
      for (const data of list) {
        const text = planPrompt(root, kind, JSON.parse(JSON.stringify({ ctx, ...data }))).text;
        const label = `${kind} ${JSON.stringify(data).slice(0, 80)}`;
        assert.doesNotMatch(text, /\{\{|\}\}/, label);
        if (kind !== "fix") assert.ok(text.includes("<planning_context>") && text.includes(noteOf(ctx)), label);
        assert.ok(text.includes(policyBlock(ctx.approvedResearch)), label);
        if (kind === "checker") assert.ok(text.includes(digestLine("checked", data.checked)), label);
        else assert.ok(text.endsWith(digestLine(data.key, data.digest)), label);
        assert.doesNotMatch(text, /OUTLINE|outline|skeleton|WIRING|plan_changes|T-\d+-\d+xx/, label);
        n++;
      }
    }
  }
  assert.ok(n >= 3 * 9, `${n} prompts rendered`);
  const ctx = CONTEXTS[0];
  const fresh = planPrompt(root, "plan", { ctx, ...CASES.plan[0] }).text;
  assert.match(fresh, /write every PLAN file the phase needs as \.planning\/phases\/01-core\/01-<MM>-PLAN\.md, numbered from 01-01/);
  assert.doesNotMatch(fresh, /already has these plans/);
  assert.match(planPrompt(root, "plan", { ctx, ...CASES.plan[1] }).text, /already has these plans: \.planning\/phases\/01-core\/01-01-PLAN\.md, \.planning\/phases\/01-core\/01-02-PLAN\.md\./);
  const gaps = planPrompt(root, "plan", { ctx, ...CASES.plan[2] }).text;
  assert.match(gaps, /Mode: gap_closure/);
  assert.match(gaps, /numbered from 01-04, each with frontmatter gap_closure: true/);
  assert.doesNotMatch(gaps, /ONE execution wave/);
  const revise = planPrompt(root, "revise", { ctx, ...CASES.revise[0] }).text;
  assert.match(revise, /Mode: revision/);
  assert.match(revise, /This is revision iteration 1 of max 3; this check found 1 issues/);
  assert.ok(revise.includes(JSON.stringify([ISSUE])));
  const checker = planPrompt(root, "checker", { ctx, ...CASES.checker[0] }).text;
  assert.match(checker, /Files per plan: warning at 8\+, blocker at 12\+/);
  assert.match(checker, /Tracer files per plan \(a plan with a type="tracer" task\): warning at 10\+, blocker at 14\+\./);
  assert.match(checker, /Carried warnings:\n- w1\n- w2/);
  assert.doesNotMatch(planPrompt(root, "checker", { ctx, ...CASES.checker[1] }).text, /Files per plan|Carried warnings/);
});

test("TP plan templates leave out an empty optional paragraph or line, never the whole template", () => {
  assert.equal(dropEmpty("a\n\n{{x}}\n\nb", { x: "" }), "a\n\nb");
  assert.equal(dropEmpty("{{x}}\n\nb", { x: "" }), "b");
  assert.equal(dropEmpty("a\n\n{{x}}", { x: "" }), "a");
  assert.equal(dropEmpty("a\n\nTitle:\n{{x}}\n\nb", { x: "" }), "a\n\nb");
  assert.equal(dropEmpty("a\nline {{x}} and {{y}}\nb", { x: "", y: "" }), "a\nb");
  assert.equal(dropEmpty("a\nline {{x}} and {{y}}\nb", { x: "", y: "1" }), "a\nline {{x}} and {{y}}\nb");
  assert.equal(dropEmpty("one {{x}}\ntwo", { x: "" }), "two");
  assert.equal(dropEmpty("no vars\n\nat all", {}), "no vars\n\nat all");
});

test("TP plan-prompt is a flow verb: an unknown kind or a missing ctx fails with exit 1", async () => {
  const run = async (argv, input) => {
    const lines = [];
    const code = await main(argv, { root, input: JSON.stringify(input), out: (l) => lines.push(l) });
    return { code, json: JSON.parse(lines.at(-1)) };
  };
  const ok = await run(["plan-prompt", "fix"], { ctx: CONTEXTS[0], id: "01-01", errors: ["e"], key: "plans", digest: "d" });
  assert.equal(ok.code, 0);
  assert.equal(ok.json.text, planPrompt(root, "fix", { ctx: CONTEXTS[0], id: "01-01", errors: ["e"], key: "plans", digest: "d" }).text);
  const bad = await run(["plan-prompt", "outline"], { ctx: CONTEXTS[0] });
  assert.equal(bad.code, 1);
  assert.match(bad.json.error, /unknown plan prompt 'outline'; one of plan/);
  const noCtx = await run(["plan-prompt", "fix"], { id: "01-01" });
  assert.equal(noCtx.code, 1);
  assert.match(noCtx.json.error, /needs ctx/);
});

test("TP the plan templates are kit parts with a contract comment, and gsd-plan.js holds none of their texts", () => {
  const kit = JSON.parse(fs.readFileSync(path.join(KIT_DIR, "kit.json"), "utf8"));
  const units = JSON.stringify(kit);
  const dir = path.join(SHIP_DIR, ".agents", "workflows", "prompts");
  const plan = fs.readdirSync(dir).filter((f) => f.startsWith("plan-"));
  assert.ok(plan.length >= 8, plan.join(", "));
  assert.ok(units.includes('".agents/workflows/lib/flow-plan.mjs"'));
  const script = fs.readFileSync(path.join(SHIP_DIR, ".agents", "workflows", "gsd-plan.js"), "utf8");
  for (const f of plan) {
    assert.ok(units.includes(`".agents/workflows/prompts/${f}"`), `${f} is a kit.json unit`);
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    assert.match(text, /^<!--[\s\S]*?-->/, `${f} starts with its contract comment`);
    // The longest literal run of each template (between variables) is not in the composition any more.
    const body = text.replace(/^<!--[\s\S]*?-->\r?\n/, "");
    const longest = body.split(/\{\{[A-Za-z_]\w*\}\}/).flatMap((s) => s.split(/\r?\n/)).sort((x, y) => y.length - x.length)[0];
    if (longest.length > 40) assert.equal(script.includes(longest), false, `${f}: "${longest.slice(0, 60)}" is still in gsd-plan.js`);
  }
});
