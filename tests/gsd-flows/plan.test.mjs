// gsd-plan.js against the fake host and the file-backed fake ph gsd: upstream plan-phase with one planner for the phase.
import assert from "node:assert/strict";
import test from "node:test";
import { NULL, runScript } from "./host.mjs";
import { makeWorld, PHASE_DIR, planText, plannerResponder } from "./world.mjs";

const plan = (w, args = {}, overrides = {}, rows) => runScript("gsd-plan", { root: w.root, args: { phaseDir: PHASE_DIR, ...args }, gsd: w.gsd, agent: plannerResponder(w, { overrides, ...(rows ? { rows } : {}) }) });
const labels = (r) => r.calls.map((c) => c.opts.label);
const editContext = (w, text) => w.write(`${PHASE_DIR}/01-CONTEXT.md`, `<decisions>\n- **D-01:** ${text}\n</decisions>\n`);
const blocker = (desc, plan = "01-01") => ({ plan, dimension: "task_completeness", severity: "blocker", required_property: `${desc} holds`, description: desc });

test("upstream 8: one planner call writes every plan of the phase; the checker judges them all; the handoff follows", async () => {
  const w = makeWorld();
  const rows = [{ id: "01-01", wave: 1 }, { id: "01-02", wave: 1 }, { id: "01-03", wave: 2, depends: ["01-01"] }];
  const r = await plan(w, {}, {}, rows);
  assert.equal(r.result.status, "planned", JSON.stringify(r.result));
  assert.deepEqual(labels(r), ["planner", "checker-1"]);
  assert.deepEqual(r.result.plans, ["01-01", "01-02", "01-03"]);
  const planner = r.calls[0];
  assert.equal(planner.opts.session, "planner");
  assert.equal(planner.opts.agentType, "gsd-planner");
  assert.match(planner.prompt, /write every PLAN file the phase needs as \.planning\/phases\/01-core\/01-<MM>-PLAN\.md, numbered from 01-01/);
  assert.match(r.calls[1].prompt, /Check the plans of phase 01 read-only: \.planning\/phases\/01-core\/01-01-PLAN\.md, \.planning\/phases\/01-core\/01-02-PLAN\.md, \.planning\/phases\/01-core\/01-03-PLAN\.md\./);
  assert.equal(r.calls[1].opts.readOnly, true);
  assert.ok(w.events.includes("handoff"));
  assert.deepEqual([r.result.research, r.result.verification], ["used existing", "passed"]);
  // No outline, skeleton review, wiring stage or per-plan planner: only the planner and the checker run.
  assert.equal(labels(r).some((l) => /outline|skeleton|architect|^plan-/.test(l)), false);
});

test("upstream 12: checker issues go back to the same planner session; at most 3 checks, then the cap stops for the owner", async () => {
  const w = makeWorld();
  let n = 0;
  const r = await plan(w, {}, { "checker-": () => ({ issues: Array.from({ length: 4 - Math.min(n++, 2) }, (_, i) => blocker(`c${i}`)) }) });
  assert.deepEqual(labels(r), ["planner", "checker-1", "revise-1", "checker-2", "revise-2", "checker-3"]);
  for (const c of r.calls.filter((x) => x.opts.label.startsWith("revise-"))) {
    assert.equal(c.opts.session, "planner");
    assert.match(c.prompt, /<revision_context>[\s\S]*Checker issues \(JSON\):[\s\S]*REVISION_CONFLICT/);
  }
  assert.match(r.calls[2].prompt, /This is revision iteration 1 of max 3; this check found 4 issues/);
  assert.deepEqual([r.result.status, r.result.stage], ["needs-owner", "Checker"]);
  assert.match(r.result.reason, /checker cap 3 reached with 2 issues/);
  assert.equal(r.result.answer.verb, "forceProceed");
  assert.ok(r.logs.includes("log Revision iteration 1/3 -- 4 blockers, 0 warnings"));
  assert.equal(w.events.some((e) => e.startsWith("handoff")), false);
});

test("upstream 12: a count that does not fall stalls; warnings count with blockers; info only passes as advisories", async () => {
  const stall = await plan(makeWorld(), {}, { "checker-": () => ({ issues: [blocker("a"), { ...blocker("b"), severity: "warning" }] }) });
  assert.deepEqual(labels(stall), ["planner", "checker-1", "revise-1", "checker-2"]);
  assert.match(stall.result.reason, /stalled: 2 issues, not below 2/);
  const info = await plan(makeWorld(), {}, { "checker-": () => ({ issues: [{ severity: "info", required_property: "a", description: "nit" }] }) });
  assert.equal(info.result.status, "planned");
  assert.deepEqual(info.result.advisories.map((x) => x.description), ["nit"]);
  const passing = await plan(makeWorld(), {}, { "checker-": (p, o, n, calls) => ({ issues: calls.some((c) => c.opts.label === "revise-1") ? [] : [blocker("x")] }) });
  assert.equal(passing.result.status, "planned");
  assert.deepEqual(labels(passing), ["planner", "checker-1", "revise-1", "checker-2"]);
});

test("upstream 10: a probe blocker counts without checker issues; a probe that could not look is a carried warning", async () => {
  const w = makeWorld();
  w.probes.vcp = { probes: [{ plan: "01-01", severity: "blocker", detail: "MISSING target" }] };
  const probe = await plan(w, { maxCheckIterations: 1 });
  assert.equal(probe.result.status, "needs-owner");
  assert.match(probe.result.reason, /checker cap 1 reached with 1 issues/);
  const unk = makeWorld();
  unk.probes.owns = { code: 69, json: { status: "unavailable", reason: "no adapter" } };
  const carried = await plan(unk, { maxCheckIterations: 1 });
  assert.equal(carried.result.status, "planned");
  assert.ok(carried.result.warnings.some((x) => x.includes("owns could not look")));
});

test("upstream 12 REVISION_CONFLICT stops at once; the answer is a ph gsd decide decision and a rerun that revises", async () => {
  const r = await plan(makeWorld(), {}, { "checker-": () => ({ issues: [blocker("x")] }), "revise-": () => ({ marker: "REVISION_CONFLICT", conflict: { issue: "x", decision: "D-01" } }) });
  assert.deepEqual([r.result.status, r.result.stage, r.result.marker], ["needs-owner", "Checker", "REVISION_CONFLICT"]);
  assert.deepEqual(r.result.conflict, { issue: "x", decision: "D-01" });
  assert.equal(r.result.answer.verb, "decide");
  assert.deepEqual(r.result.answer.args, { existing: "revise" });
  assert.match(r.result.answer.command, /ph\.mjs gsd decide 01 --text/);
  assert.doesNotMatch(r.result.answer.command, /--outline|--plans/);
  assert.equal(labels(r).filter((l) => l.startsWith("revise-")).length, 1);
});

test("owner markers of the planner become needs-owner; a quota failure of the checker fails without retry", async () => {
  const split = await plan(makeWorld(), {}, { planner: () => ({ marker: "## PHASE SPLIT RECOMMENDED", question: "split into two?", plans: ["a", "b"] }) });
  assert.deepEqual([split.result.status, split.result.stage], ["needs-owner", "Plan"]);
  assert.equal(split.result.question, "split into two?");
  assert.deepEqual(split.result.plans, ["a", "b"]);
  const quota = await plan(makeWorld(), {}, { "checker-": () => NULL("agent error: usage limit reached") });
  assert.equal(quota.result.status, "failed");
  assert.equal(labels(quota).filter((l) => l === "checker-1").length, 1);
  const ok = await plan(makeWorld());
  for (const c of ok.calls) assert.doesNotMatch(c.prompt, /<tasks>|<task>/);
});

test("GSDF-03 an input change changes the planner prompt digest; an unsafe phase dir is refused before any shell call", async () => {
  const first = await plan(makeWorld());
  const w = makeWorld();
  editContext(w, "changed");
  const second = await plan(w);
  const digestOf = (r) => r.calls.find((c) => c.opts.label === "planner").prompt.match(/Input digest \(plans\): (\S+)/)[1];
  assert.notEqual(digestOf(first), digestOf(second));
  const bad = await runScript("gsd-plan", { root: w.root, args: { phaseDir: ".planning/phases/01-a&b" }, gsd: w.gsd });
  assert.equal(bad.result.status, "failed");
  assert.equal(bad.shells.length, 0);
});

test("GSDF-15 argument validation fails before any agent", async () => {
  const w = makeWorld();
  for (const args of [{ maxCheckIterations: 4 }, { existing: "sometimes" }, { existing: "revise", replan: true }, { mode: "outline" }, { forceProceed: { reason: " " } }, { forceProceed: { reason: "we will fix it later" } }, { reviewGuidance: "" }]) {
    const r = await plan(w, args);
    assert.equal(r.result.status, "failed", JSON.stringify(args));
    assert.equal(r.calls.length, 0);
  }
});

test("upstream 5.1 research: missing research stops, a skip needs a reason, gsd.research false skips it without asking", async () => {
  const w = makeWorld({ research: false });
  const r1 = await plan(w);
  assert.deepEqual([r1.result.status, r1.result.stage], ["needs-owner", "Research"]);
  const r2 = await plan(w, { skipResearch: true, researchSkipReason: "" });
  assert.deepEqual([r2.result.status, r2.result.stage], ["needs-owner", "Research"]);
  const r3 = await plan(w, { skipResearch: true, researchSkipReason: "trivial phase" });
  assert.equal(r3.result.status, "planned");
  assert.ok(r3.logs.includes("log research skipped: trivial phase"));
  const off = await plan(makeWorld({ research: false, overlay: { gsd: { research: false } } }));
  assert.equal(off.result.status, "planned", JSON.stringify(off.result));
  assert.equal(off.result.research, "skipped");
  assert.ok(off.logs.some((l) => l.startsWith("log research skipped: gsd.research is off")));
  assert.match(off.calls[0].prompt, /Approved research: NONE/);
  const w4 = makeWorld({ files: { [`${PHASE_DIR}/01-DISCUSS-CHECKPOINT.json`]: "{}" } });
  assert.deepEqual([(await plan(w4)).result.stage], ["Discuss"]);
});

test("GSDF-14 with skipResearch and an old report on disk every role prompt says Approved research: NONE", async () => {
  const r = await plan(makeWorld(), { skipResearch: true, researchSkipReason: "no unknowns" });
  assert.ok(r.calls.length >= 2);
  for (const c of r.calls) assert.match(c.prompt, /<research_input_policy>\nApproved research: NONE\. Do not read or use any RESEARCH\.md on disk\./, c.opts.label);
  const approved = await plan(makeWorld());
  assert.match(approved.calls[0].prompt, /Approved research: \.planning\/phases\/01-core\/01-RESEARCH\.md\. Read and use only this report\./);
});

test("GSDF-17 the planner prompt carries planning_context and the specless block", async () => {
  const r = await plan(makeWorld());
  const p = r.calls.find((c) => c.opts.label === "planner").prompt;
  for (const s of ["<planning_context>", "Phase: 01 (Core)", "- .planning/STATE.md", "- .planning/phases/01-core/01-CONTEXT.md (user decisions: locked, do not revisit)", "Phase requirement IDs (every ID must appear in a plan's `requirements` field): R-1", "TRACER_MODE: true", "REVERSIBILITY_GATES: true", "MVP_MODE: false", "WALKING_SKELETON: false", "Granularity: standard", "<specless_edges>", "must_haves.prohibitions", "Threat ids `T-01-NN` are unique within the phase"]) assert.ok(p.includes(s), s);
  assert.doesNotMatch(p, /outline|plan_changes|T-\d+-\d+xx/i);
});

test("GSDF-18 planner and checker resolve their own roles; planner, revision and repair turns share one session", async () => {
  const w = makeWorld();
  w.structureErrors = { [`${PHASE_DIR}/01-01-PLAN.md`]: [["missing must_haves"]] };
  const r = await plan(w, { roles: { planner: { model: "p/plan-model", effort: "high" }, checker: { model: "p/check-model" } } }, { "checker-": (p, o, n, calls) => ({ issues: calls.some((c) => c.opts.label === "revise-1") ? [] : [blocker("x")] }) });
  assert.equal(r.result.status, "planned");
  for (const c of r.calls.filter((x) => ["planner", "fix-01-01", "revise-1"].includes(x.opts.label))) assert.deepEqual([c.opts.role, c.opts.model, c.opts.effort, c.opts.session], ["planner", "p/plan-model", "high", "planner"], c.opts.label);
  const checker = r.calls.find((c) => c.opts.label === "checker-1");
  assert.deepEqual([checker.opts.role, checker.opts.model, checker.opts.session], ["checker", "p/check-model", undefined]);
});

test("GSDF-25 the structure fixer gets the exact error list once in the planner session; a second failure fails the run", async () => {
  const w = makeWorld();
  w.structureErrors = { [`${PHASE_DIR}/01-01-PLAN.md`]: [["missing frontmatter field must_haves"], ["missing frontmatter field must_haves"]] };
  const r = await plan(w);
  const fix = r.calls.find((c) => c.opts.label === "fix-01-01");
  assert.match(fix.prompt, /- missing frontmatter field must_haves/);
  assert.equal(fix.opts.session, "planner");
  assert.equal(r.result.status, "failed");
});

test("upstream 6: recorded plans are kept; changed plans ask the owner; existing revise, existing keep and replan answer it", async () => {
  const w = makeWorld();
  assert.equal((await plan(w)).result.status, "planned");
  const again = await plan(w);
  assert.deepEqual(labels(again), []);
  assert.ok(again.logs.includes("log plans kept: 01-01, 01-02 (unchanged since recorded)"));
  assert.ok(again.logs.includes("log checker skipped: plans unchanged since the last passing check"));
  editContext(w, "a new decision");
  const asked = await plan(w);
  assert.deepEqual([asked.result.status, asked.result.stage], ["needs-owner", "Plan"]);
  assert.deepEqual(asked.result.answer.args, { existing: "revise" });
  assert.deepEqual(labels(asked), []);
  const revise = await plan(w, { existing: "revise" });
  assert.equal(revise.result.status, "planned");
  assert.match(revise.calls[0].prompt, /The phase already has these plans: \.planning\/phases\/01-core\/01-01-PLAN\.md, \.planning\/phases\/01-core\/01-02-PLAN\.md\. Keep them and revise them in place/);
  editContext(w, "another decision");
  const keep = await plan(w, { existing: "keep" });
  assert.deepEqual(labels(keep), ["checker-1"]);
  const replan = await plan(w, { replan: true });
  assert.ok(w.events.includes("supersede --keep "));
  assert.deepEqual(labels(replan), ["planner", "checker-1"]);
  assert.doesNotMatch(replan.calls[0].prompt, /already has these plans/);
});

test("GSDF-27 a planner that returns nothing useful: plans on disk go to the structure check, none is inconclusive", async () => {
  const w = makeWorld();
  const garbage = await plan(w, {}, { planner: () => { w.write(`${PHASE_DIR}/01-01-PLAN.md`, planText("01-01")); return { marker: "whatever" }; } });
  assert.equal(garbage.result.status, "planned");
  assert.ok(garbage.logs.includes("log planner: no recognised marker; the structure check decides"));
  const none = await plan(makeWorld(), {}, { planner: () => ({ marker: "hmm" }) });
  assert.deepEqual([none.result.status, none.result.stage], ["needs-owner", "Plan"]);
  assert.match(none.result.reason, /inconclusive/);
});

test("GSDF-28 forceProceed at the cap records the override in the result and STATE; named issues must cover what is left", async () => {
  const w = makeWorld();
  const issue = () => ({ issues: [{ plan: "01-01", dimension: "scope", severity: "blocker", required_property: "p", description: "still open" }] });
  const r = await plan(w, { forceProceed: { reason: "owner accepts" }, maxCheckIterations: 1 }, { "checker-": issue });
  assert.equal(r.result.status, "planned", JSON.stringify(r.result));
  assert.equal(r.result.override.reason, "owner accepts");
  assert.equal(r.result.override.accepted[0].description, "still open");
  assert.equal(r.result.verification, "passed with override");
  assert.ok(w.events.some((e) => e.startsWith("state override") && e.includes("still open")));
  const named = await plan(makeWorld(), { forceProceed: { reason: "accepted", issues: [{ plan: "01-02", dimension: "other" }] }, maxCheckIterations: 1 }, { "checker-": issue });
  assert.deepEqual([named.result.status, named.result.stage], ["needs-owner", "Checker"]);
  assert.match(named.result.reason, /does not name every issue left/);
  assert.deepEqual(named.result.answer.args.forceProceed.issues, [{ plan: "01-02", dimension: "other" }, { plan: "01-01", dimension: "scope" }]);
  // A named issue is accepted from the start: never counted, never sent to the planner.
  const w3 = makeWorld();
  const first = await plan(w3, { forceProceed: { reason: "accepted", issues: [{ plan: "01-01", dimension: "scope" }] } }, { "checker-": issue });
  assert.equal(first.result.status, "planned");
  assert.deepEqual(labels(first), ["planner", "checker-1"]);
  assert.equal(first.result.override.mode, "issues");
  const c = await plan(makeWorld(), { forceProceed: { reason: "go" } }, { "checker-": issue, "revise-": () => ({ marker: "REVISION_CONFLICT" }) });
  assert.equal(c.result.status, "needs-owner");
});

test("upstream 13/13a: a coverage failure offers re-plan (existing revise); a passing set records STATE and annotates ROADMAP", async () => {
  const w = makeWorld();
  w.coverage = { passed: false, decisions: { uncovered: ["D-02"] } };
  const r = await plan(w);
  assert.deepEqual([r.result.stage, r.result.answer.args], ["Handoff", { existing: "revise" }]);
  assert.equal(w.events.some((e) => e.startsWith("handoff")), false);
  const ok = makeWorld();
  const p = await plan(ok);
  assert.equal(p.result.planRevision, "rev1");
  assert.ok(ok.events.includes("state planned-phase --phase 01 --plans 2"), ok.events.join("|"));
  assert.ok(ok.events.indexOf("record handoff") < ok.events.indexOf("annotate"));
});

function gapWorld(extra = {}) {
  const done = {};
  for (const id of ["01-01", "01-02"]) { done[`${PHASE_DIR}/${id}-PLAN.md`] = planText(id); done[`${PHASE_DIR}/${id}-SUMMARY.md`] = "s\n"; }
  return makeWorld({ files: done, verification: { status: "gaps_found", sha: "ver1", gaps: [{ id: "G1" }, { id: "G2" }] }, ...extra });
}
const gapRows = [{ id: "01-03", wave: 1, gap: true }, { id: "01-04", wave: 2, gap: true, depends: ["01-03"] }];

test("upstream --gaps: the planner writes gap_closure plans numbered after the others; gap plans may depend on each other", async () => {
  const w = gapWorld();
  const r = await plan(w, { mode: "gaps" }, {}, gapRows);
  assert.equal(r.result.status, "planned", JSON.stringify(r.result));
  assert.deepEqual(r.result.plans, ["01-03", "01-04"]);
  assert.match(r.calls[0].prompt, /numbered from 01-03, each with frontmatter gap_closure: true/);
  assert.match(r.calls[0].prompt, /Mode: gap_closure/);
  assert.equal(r.calls[0].opts.session, "planner");
  assert.ok(w.events.includes("handoff --plans 01-03,01-04 --prefix gap"), w.events.join("|"));
  assert.match(r.calls[1].prompt, /01-03-PLAN\.md, \.planning\/phases\/01-core\/01-04-PLAN\.md\./);
  // No kit cap: a later gap round plans again after a gap wave ran.
  w.write(`${PHASE_DIR}/01-03-SUMMARY.md`, "s\n");
  w.write(`${PHASE_DIR}/01-04-SUMMARY.md`, "s\n");
  const second = await plan(w, { mode: "gaps" }, {}, [{ id: "01-05", wave: 1, gap: true }]);
  assert.equal(second.result.status, "planned");
  assert.deepEqual(second.result.plans, ["01-05"]);
  const notGaps = await plan(makeWorld({ verification: { status: "passed" } }), { mode: "gaps" });
  assert.equal(notGaps.result.status, "refused");
});

test("GSDF-31 docs commits name the exact plan paths when commit_policy.docs is on and never otherwise", async () => {
  const on = makeWorld({ overlay: { gsd: { commit_policy: { docs: true, code: "per-wave" } } } });
  await plan(on);
  const commits = on.events.filter((e) => e.startsWith("commit"));
  assert.equal(commits.length, 1);
  assert.match(commits[0], /^commit docs\(01\): plans for phase 01 --files \.planning\/phases\/01-core\/01-01-PLAN\.md \.planning\/phases\/01-core\/01-02-PLAN\.md$/);
  const off = makeWorld();
  await plan(off);
  assert.equal(off.events.some((e) => e.startsWith("commit")), false);
});

test("GSDF-33 a COMPLETE phase is refused without force and spawns nothing; force warns and replans", async () => {
  const w = makeWorld({ status: "COMPLETE" });
  const r = await plan(w);
  assert.equal(r.result.status, "refused");
  assert.match(r.result.reason, /01-VERIFICATION\.md/);
  assert.equal(r.calls.length, 0);
  const forced = await plan(w, { force: true });
  assert.equal(forced.result.status, "planned");
  assert.ok(forced.logs.some((l) => /warning: =+ replanning COMPLETE phase/.test(l)));
});

test("upstream 5.65 map drift is advice only and gsd-plan takes no phase lease", async () => {
  const r = await plan(makeWorld());
  assert.equal(r.result.status, "planned");
  const flowVerbs = r.shells.filter((s) => s.argv[1] === ".agents/workflows/lib/gsd-flow.mjs").map((s) => s.argv[2]);
  assert.equal(flowVerbs.includes("lock"), false);
  assert.equal(flowVerbs.includes("unlock"), false);
  assert.ok(flowVerbs.includes("map-drift"));
});

test("GSDF-37 planReview runs the nested plan-review workflow; non-dropping counts end needs-owner", async () => {
  const w = makeWorld();
  const high = () => ({ issues: [{ severity: "high", actionable: true, description: "cites a missing symbol" }] });
  const r = await plan(w, { planReview: true }, {
    "find-": high,
    "verify-": (p) => ({ verdicts: [...p.matchAll(/"id":"(C[\d-]+)"/g)].map((m) => ({ id: m[1], valid: true })) }),
    "judge-": (p) => ({ decisions: [...p.matchAll(/"id":"(C[\d-]+)"/g)].map((m) => ({ id: m[1], keep: true })) }),
    "editor-": () => ({ marker: "REVISION COMPLETE" }),
  });
  assert.deepEqual([r.result.status, r.result.stage], ["needs-owner", "Plan review"]);
  assert.match(r.result.reason, /not converging/);
  assert.doesNotMatch(r.result.answer.command, /CONTEXT/);
  assert.equal(labels(r).filter((l) => l.startsWith("editor-")).length, 1);
  assert.ok(labels(r).some((l) => l === "find-01-01-source-grounding"));
  assert.ok(r.result.options.every((o) => !/CONTEXT/.test(o)), JSON.stringify(r.result.options));
});

test("GSDF-37 a converging plan review regenerates the handoff with a new planRevision", async () => {
  const w = makeWorld();
  let cycle = 0;
  const r = await runScript("gsd-plan-review", {
    root: w.root, gsd: w.gsd, args: { phaseDir: PHASE_DIR, plans: ["01-01"] },
    agent: (p, o) => {
      if (o.label.startsWith("find-")) return { issues: cycle === 0 ? [{ severity: "high", description: "x" }] : [] };
      if (o.label.startsWith("verify-")) return { verdicts: [{ id: /"id":"([^"]+)"/.exec(p)[1], valid: true }] };
      if (o.label.startsWith("judge-")) return { decisions: [{ id: /"id":"([^"]+)"/.exec(p)[1], keep: true }] };
      if (o.label.startsWith("editor-")) { cycle++; w.handoff = { planRevision: "rev2", waves: [{ wave: 1 }] }; w.write(`${PHASE_DIR}/01-01-PLAN.md`, planText("01-01")); return { marker: "REVISION COMPLETE" }; }
      return null;
    },
  });
  assert.deepEqual([r.result.status, r.result.planRevision, r.result.cycles], ["converged", "rev2", 2]);
  assert.match(r.calls.find((c) => c.opts.label === "find-01-01-source-grounding").prompt, /source-grounding\.md/);
});
