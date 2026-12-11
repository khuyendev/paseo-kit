// THIN.md stage 2 for gsd-plan (TP, kit feedback 87): the deterministic parts of gsd-plan as pure flow verbs of
// lib/flow-plan.mjs (no record written): plan-args, plan-probes, plan-round, plan-force, plan-validation. gsd-plan follows
// upstream plan-phase with one planner for the phase (owner 2026-12-11).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { main } from "../../ship/.agents/workflows/lib/gsd-flow.mjs";
import { planArgs, planForce, planProbes, planRound, planValidation, SCHEMAS } from "../../ship/.agents/workflows/lib/flow-plan.mjs";
import { makeTempDir } from "../helpers/temp.mjs";

const G = { max_check_iterations: 3, plan_review: false, granularity: "standard", plan_limits: { tasks_per_plan: 3, plans_per_phase: 8, waves_per_phase: 4 }, roles: { checker: { model: "c" } } };
// The composition policies as gsd-plan.js resolves them (kit feedback 87, RF: only the script reads them).
const policyOf = (a, g) => ({ mode: a.mode ?? "plan", tracer: a.tracer ?? true, reversibilityGates: a.reversibilityGates ?? true, granularity: g.granularity, maxCheckIterations: a.maxCheckIterations ?? g.max_check_iterations, planReview: a.planReview ?? g.plan_review });
const args = (a, g = G, adapter = {}) => planArgs(makeTempDir(), { args: a, policy: policyOf(a, g), gsd: g, adapter });

test("TP plan-args checks the arguments in the GSDF-15 order and answers the first problem", () => {
  const bad = [
    [{ mode: "x", maxCheckIterations: 9 }, "mode must be plan or gaps, not x"],
    [{ maxCheckIterations: 1.5 }, "maxCheckIterations must be an integer 1..3, not 1.5"],
    [{ existing: "add" }, 'existing must be revise or keep, not "add"'],
    [{ existing: "keep", replan: true }, "replan plans the phase from scratch; it cannot go with existing"],
    [{ forceProceed: { reason: " " } }, "forceProceed needs a non-empty reason"],
    [{ forceProceed: { reason: "ok", issues: [{ plan: "", dimension: "x" }] } }, "forceProceed.issues needs a non-empty list of {plan (a plan id, null for a phase-level issue), dimension}"],
    [{ reviewGuidance: "" }, "reviewGuidance needs non-empty text"],
  ];
  for (const [a, reason] of bad) assert.deepEqual(args(a), { status: "failed", reason, code: 1 }, reason);
  assert.match(args({ forceProceed: { reason: "we fix it later" } }).reason, /promises a follow-up \("later"\)/);
  assert.deepEqual(args({ skipResearch: true }), { status: "needs-owner", stage: "Research", reason: "skipResearch needs a researchSkipReason", code: 1 });
});

test("TP plan-args normalises the arguments and answers the settings each revision key hashes", () => {
  const r = args({ roles: { planner: { model: "p" } }, existing: "revise", forceProceed: { reason: "ok", issues: [{ plan: null, dimension: "scope" }] } }, { ...G, tracer_extra_files: 3, files_per_plan: { warning: 8, blocker: 12 } }, { stack_skill: "flutter" });
  assert.equal(r.status, "ok");
  assert.deepEqual([r.mode, r.tracer, r.reversibilityGates, r.maxCheckIterations, r.planReview, r.existing, r.replan], ["plan", true, true, 3, false, "revise", false]);
  assert.deepEqual(r.forcedIssues, [{ plan: null, dimension: "scope" }]);
  assert.deepEqual(r.roles, { planner: { role: "planner", model: "p" }, checker: { role: "checker" } });
  const planning = { tracer: true, reversibilityGates: true, granularity: "standard", plan_limits: G.plan_limits, stack_skill: "flutter" };
  // Kit feedback W20: the planner's role is how a plan was written, not a planning input; the checker's role is the check's.
  assert.equal(JSON.stringify(r.settings), JSON.stringify({ plans: planning, checked: { ...planning, checker: { model: "c" }, maxCheckIterations: 3, tracerExtraFiles: 3, filesPerPlan: { warning: 8, blocker: 12 } } }));
  assert.deepEqual(r.schemas, JSON.parse(JSON.stringify(SCHEMAS)));
  assert.deepEqual(Object.keys(SCHEMAS).sort(), ["checker", "planner"]);
  assert.equal(SCHEMAS.planner.properties.plan_changes, undefined);
});

test("TP plan-probes turns the three probes into issues; a probe that could not look is unresolvable", () => {
  const runs = {
    "verify-command-paths": { code: 69, json: { reason: "no shell" } },
    "verify-failure-directions": { code: 1, json: { findings: [{ plan: "01-01", severity: "info", message: "i" }, { plan: "01-02", detail: "d" }, { severity: "ERROR", description: "e" }] } },
    owns: { code: 1, json: { problems: [{ plan: "01-01", severity: "warning", message: "overlap" }], files_per_plan: { warning: 3, blocker: 5 }, plans: [{ id: "01-01", files_modified: [1, 2, 3, 4, 5] }] } },
  };
  assert.deepEqual(planProbes(".", { runs }).found, [
    { probe: "verify-command-paths", dimension: "verify-command-paths", severity: "warning", unresolvable: true, description: "verify-command-paths could not look: no shell" },
    { probe: "verify-failure-directions", dimension: "verify-failure-directions", plan: "01-02", severity: "warning", required_property: "verify-failure-directions probe passes", description: "d" },
    { probe: "verify-failure-directions", dimension: "verify-failure-directions", plan: null, severity: "blocker", required_property: "verify-failure-directions probe passes", description: "e" },
    { probe: "owns", dimension: "owns", plan: "01-01", severity: "blocker", required_property: "owns probe passes", description: "overlap" },
  ]);
});

test("TP plan-round counts BLOCKER and WARNING entries, keeps INFO as advisories, carries unresolvable probes and takes out forced issues", () => {
  const issues = [{ plan: "01-01", dimension: "scope", severity: "blocker", description: "a" }, { plan: "01-02", dimension: "links", severity: "warning", description: "b" }, { plan: "01-01", severity: "info", description: "c" }, { plan: "01-03", dimension: "x", severity: "odd", description: "d" }];
  const probes = [{ probe: "owns", dimension: "owns", plan: "01-02", severity: "blocker", description: "o" }, { probe: "verify-command-paths", severity: "warning", unresolvable: true, description: "could not look" }];
  const r = planRound(".", { issues, probes, scope: ["01-01", "01-02", "01-03"], forced: [{ plan: "01-02", dimension: "owns" }] });
  assert.deepEqual([r.count, r.blockers, r.warnings], [3, 2, 1]);
  assert.deepEqual(r.issues.map((i) => [i.description, i.severity]), [["a", "blocker"], ["b", "warning"], ["d", "blocker"]]);
  assert.deepEqual(r.advisories, [{ lane: "checker", plan: "01-01", description: "c" }]);
  assert.deepEqual(r.carried, ["verify-command-paths: could not look"]);
  assert.deepEqual(r.accepted, [{ plan: "01-02", dimension: "owns", description: "o" }]);
});

test("TP plan-force: no forceProceed stops with the answer; {reason} accepts everything; named issues must cover what is left", () => {
  const remaining = [{ plan: "01-01", dimension: "scope", description: "a" }, { plan: "09-09", dimension: "Links", description: "b" }];
  const scope = ["01-01", "01-02"];
  assert.deepEqual(planForce(".", { remaining, scope }), { stop: "stuck", answer: [{ plan: "01-01", dimension: "scope" }, { plan: null, dimension: "links" }] });
  assert.deepEqual(planForce(".", { remaining: [], scope }), { passed: true });
  const all = planForce(".", { remaining, scope, force: { reason: "accepted" } });
  assert.equal(all.override.mode, "all");
  assert.equal(all.warnAll, true);
  assert.deepEqual(all.lines, ["01-01 [scope]: a", "phase [links]: b"]);
  const named = planForce(".", { remaining: remaining.slice(0, 1), scope, force: { reason: "ok", issues: [{ plan: "01-02", dimension: "owns" }] }, accepted: [{ plan: "01-02", dimension: "owns", description: "o" }] });
  assert.equal(named.stop, "uncovered");
  assert.deepEqual(named.answer, [{ plan: "01-02", dimension: "owns" }, { plan: "01-01", dimension: "scope" }]);
  const met = planForce(".", { remaining: [], scope, force: { reason: "ok", issues: [{ plan: "01-02", dimension: "owns" }, { plan: "01-02", dimension: "never" }] }, accepted: [{ plan: "01-02", dimension: "owns", description: "o" }] });
  assert.deepEqual([met.override.mode, met.override.accepted.length, met.override.unused], ["issues", 1, [{ plan: "01-02", dimension: "never" }]]);
});

test("TP plan-validation: the Dimension 8 note, the warnings, the log line and the commit of the validation strategy step", () => {
  assert.deepEqual(planValidation(".", { off: "gsd.validation_strategy is off", approvedResearch: "R.md" }), { validation: { skipped: "gsd.validation_strategy is off" }, report: null, warnings: [], log: null, commit: null });
  assert.deepEqual(planValidation(".", { approvedResearch: null }).validation, { skipped: "no approved research in this run" });
  assert.deepEqual(planValidation(".", { approvedResearch: "R.md", strategy: { status: "no-section" } }), { validation: { skipped: "the approved research has no Validation Architecture section" }, report: { status: "no-section" }, warnings: ["validation: R.md has no Validation Architecture section; no VALIDATION.md was written and Dimension 8 is skipped"], log: null, commit: null });
  assert.deepEqual(planValidation(".", { approvedResearch: "R.md", strategy: { status: "written", path: "V.md" } }), { validation: { path: "V.md" }, report: { status: "written", path: "V.md" }, warnings: [], log: "validation strategy written: V.md", commit: "V.md" });
  const kept = planValidation(".", { approvedResearch: "R.md", strategy: { status: "kept", path: "V.md", stale: true } });
  assert.deepEqual([kept.log, kept.commit, kept.warnings.length], ["validation strategy kept: V.md", null, 1]);
});

test("TP the planning verbs are flow verbs that write nothing", async () => {
  const root = makeTempDir();
  const before = fs.readdirSync(root);
  for (const [argv, input] of [[["plan-args"], { args: {}, policy: policyOf({}, G), gsd: G }], [["plan-probes"], { runs: {} }], [["plan-round"], {}], [["plan-force"], {}], [["plan-validation"], {}]]) {
    const lines = [];
    const code = await main(argv, { root, input: JSON.stringify(input), out: (l) => lines.push(l) });
    assert.equal(code, 0, `${argv.join(" ")}: ${lines.at(-1)}`);
  }
  assert.deepEqual(fs.readdirSync(root), before);
});
