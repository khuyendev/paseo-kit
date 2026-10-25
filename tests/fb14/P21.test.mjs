// Kit feedback W21. plan_changes marks only a plan of the same wave whose owns hold the path. An earlier wave is logged
// and not stored (the planner makes the change in its own plan). A later wave is a note the planner reads when planned,
// not a re-plan of a plan already recorded. The same-wave drain bound stays.
import assert from "node:assert/strict";
import test from "node:test";
import { main } from "../../ship/.agents/workflows/lib/gsd-flow.mjs";
import { planChanges, planReplanDrain, planRun, readPlanState } from "../../ship/.agents/workflows/lib/flow-plan-state.mjs";
import { runScript } from "../gsd-flows/host.mjs";
import { makeWorld, outlineText, PHASE_DIR as PD, plannerResponder, planText } from "../gsd-flows/world.mjs";

const SETTINGS = { freeze: "f", plan: "p", checked: "c" };
const labels = (r) => r.calls.map((c) => c.opts.label);
const planCalls = (r, id) => r.calls.filter((c) => c.opts.label === `plan-${id}`);
const flow = async (root, argv, input) => {
  const lines = [];
  const code = await main(argv, { root, input: JSON.stringify(input), out: (l) => lines.push(l) });
  return { code, json: JSON.parse(lines.at(-1)) };
};

function world(rows) {
  const w = makeWorld();
  w.write(`${PD}/01-PLAN-OUTLINE.md`, outlineText(rows));
  w.write(`${PD}/01-PLAN-OUTLINE.manifest.json`, JSON.stringify({ phase: "1", plans: rows.map((r) => ({ id: r.id, owns: [`Path:src/${r.id}/`], requirements: ["R-1"] })) }));
  planRun(w.root, PD, { run: "wf_a", settings: SETTINGS });
  return w;
}

const SAME = [{ id: "01-01", wave: 1 }, { id: "01-02", wave: 1 }];
const CROSS = [{ id: "01-01", wave: 1 }, { id: "01-02", wave: 2, depends: ["01-01"] }];

test("P21 W21 plan-changes marks a same-wave plan only when its owns hold the path, and the drain still sees that mark", () => {
  const w = world(SAME);
  const marked = planChanges(w.root, PD, { run: "wf_a", nn: "01", session: "planner:01-02", by: "plan-01-02", changes: [
    { plan: "01-01", path: "src/01-01/nav.dart", change: "add the method" },
    { plan: "01-01", path: "src/other.js", change: "not its file" },
    { plan: "01-02", change: "own plan" },
    { plan: "05-01", change: "other phase" },
  ] });
  assert.deepEqual(marked.marked, ["01-01"]);
  assert.deepEqual(marked.noted, []);
  assert.ok(marked.logs.some((l) => l === "plan 01-01 marked for re-planning by plan-01-02: add the method"));
  assert.ok(marked.logs.some((l) => /src\/other\.js is not in its owns/.test(l)), marked.logs.join("\n"));
  assert.equal(marked.logs.some((l) => /own plan|other phase|05-01/.test(l)), false);
  const again = planChanges(w.root, PD, { run: "wf_a", nn: "01", session: "planner:01-02", by: "plan-01-02", changes: [{ plan: "01-01", path: "src/01-01/nav.dart", change: "add the method" }] });
  assert.equal(again.rev, marked.rev, "the same mark again writes nothing");
  assert.equal(readPlanState(w.root, PD).replan["01-01"].notes.length, 1);
  const drain = planReplanDrain(w.root, PD, { run: "wf_a", scope: ["01-01", "01-02"], pass: 1, max: 1 });
  assert.equal(drain.act, "replan");
  assert.deepEqual(drain.open, ["01-01"]);
  const spent = planReplanDrain(w.root, PD, { run: "wf_a", scope: ["01-01", "01-02"], pass: 2, max: 1 });
  assert.equal(spent.act, "stop");
});

test("P21 W21 a cross-wave plan_changes is not a mark: earlier is only logged, later is a note the drain ignores", () => {
  const w = world(CROSS);
  const earlier = planChanges(w.root, PD, { run: "wf_a", nn: "01", session: "planner:01-02", by: "plan-01-02", changes: [{ plan: "01-01", path: "src/01-01/a.js", change: "add the method" }] });
  assert.deepEqual([earlier.marked, earlier.noted], [[], []]);
  assert.match(earlier.logs[0], /earlier-wave plan 01-01 is not a re-plan mark \(plan-01-02\): add the method/);
  assert.deepEqual(readPlanState(w.root, PD).replan, {});
  assert.deepEqual(readPlanState(w.root, PD).notes, {});
  const later = planChanges(w.root, PD, { run: "wf_a", nn: "01", session: "planner:01-01", by: "plan-01-01", changes: [{ plan: "01-02", path: "src/01-02/later.js", change: "follow the new range" }] });
  assert.deepEqual(later.marked, []);
  assert.deepEqual(later.noted, ["01-02"]);
  assert.match(later.logs[0], /01-02 noted for its planner by plan-01-01 \(later wave, not a re-plan\)/);
  assert.equal(planReplanDrain(w.root, PD, { run: "wf_a", scope: ["01-01", "01-02"], pass: 1, max: 1 }).act, "clear");
  const note = readPlanState(w.root, PD).notes["01-02"];
  assert.deepEqual(note.notes, [{ by: "plan-01-01", change: "follow the new range", path: "src/01-02/later.js" }]);
  assert.equal(note.given, null);
});

test("P21 W21 plan-changes refuses a reply without run, nn or by, and an empty reply writes nothing", async () => {
  const w = world(SAME);
  const refused = await flow(w.root, ["plan-changes", PD], { nn: "01", session: "planner:01-02", by: "plan-01-02", changes: [{ plan: "01-01", path: "src/01-01/a.js", change: "x" }] });
  assert.equal(refused.code, 1);
  assert.match(refused.json.reason, /run, nn and by/);
  const none = planChanges(w.root, PD, { run: "wf_a", nn: "01", session: "planner:01-02", by: "plan-01-02", changes: [] });
  assert.deepEqual(none, { status: "ok", marked: [], noted: [], logs: [] });
});

test("P21 W21 cross-wave planners do not mark each other; the later plan reads the note once, when it is planned", async () => {
  const w = makeWorld();
  const overrides = {
    "plan-01-01": () => {
      w.write(`${PD}/01-01-PLAN.md`, planText("01-01", { wave: 1 }));
      return { marker: "## PLANNING COMPLETE", plan_changes: [{ plan: "01-02", path: "src/01-02/later.js", change: "follow the new range" }] };
    },
    "plan-01-02": () => {
      w.write(`${PD}/01-02-PLAN.md`, planText("01-02", { wave: 2, depends: ["01-01"] }));
      return { marker: "## PLANNING COMPLETE", plan_changes: [{ plan: "01-01", path: "src/01-01/earlier.js", change: "add the method" }] };
    },
  };
  const r = await runScript("gsd-plan", { root: w.root, gsd: w.gsd, args: { phaseDir: PD, planReview: false, maxSkeletonPasses: 1 }, agent: plannerResponder(w, { overrides }) });
  assert.equal(r.result.status, "planned", JSON.stringify(r.result));
  assert.equal(planCalls(r, "01-01").length, 1, labels(r).join(", "));
  assert.equal(planCalls(r, "01-02").length, 1, labels(r).join(", "));
  assert.match(planCalls(r, "01-02")[0].prompt, /note for this plan from plan-01-01 \(not a re-plan\): src\/01-02\/later\.js — follow the new range/);
  assert.ok(r.logs.some((l) => /earlier-wave plan 01-01 is not a re-plan mark/.test(l)), r.logs.join("\n"));
  assert.ok(r.logs.some((l) => /01-02 noted for its planner by plan-01-01 \(later wave, not a re-plan\)/.test(l)), r.logs.join("\n"));
  assert.equal(r.logs.some((l) => /marked for re-planning/.test(l)), false, r.logs.join("\n"));
  assert.equal(r.calls.some((c) => String(c.opts.label).startsWith("checker-")), true);
  assert.deepEqual(readPlanState(w.root, PD).replan, {});
});

test("P21 W21 a later-wave note after the plan was recorded does not re-plan it, and the next run keeps the plan", async () => {
  const w = makeWorld();
  let checks = 0;
  const overrides = {
    "checker-": () => (checks++ === 0 ? { issues: [{ plan: "01-01", dimension: "key_links", severity: "blocker", required_property: "range", description: "01-02 must follow the new range" }] } : { issues: [], resolved: [{ id: "open-1", evidence: "ok" }] }),
    "revise-01-01": () => ({ marker: "## REVISION COMPLETE", plan_changes: [{ plan: "01-02", path: "src/01-02/later.js", change: "follow the new range" }] }),
  };
  const r = await runScript("gsd-plan", { root: w.root, gsd: w.gsd, args: { phaseDir: PD, planReview: false }, agent: plannerResponder(w, { overrides }) });
  assert.equal(r.result.status, "planned", JSON.stringify(r.result));
  assert.equal(planCalls(r, "01-02").length, 1, labels(r).join(", "));
  assert.ok(r.logs.some((l) => /01-02 noted for its planner by revise-01-01-1 \(later wave, not a re-plan\): follow the new range/.test(l)), r.logs.join("\n"));
  assert.equal(readPlanState(w.root, PD).replan["01-02"], undefined);
  assert.equal(readPlanState(w.root, PD).notes["01-02"].notes[0].change, "follow the new range");
  const again = await runScript("gsd-plan", { root: w.root, gsd: w.gsd, runId: "wf_20261020-130000_cd34", args: { phaseDir: PD, planReview: false }, agent: plannerResponder(w, {}) });
  assert.equal(again.result.status, "planned", JSON.stringify(again.result));
  assert.equal(planCalls(again, "01-02").length, 0, `01-02 kept: ${labels(again).join(", ")}`);
  assert.equal(readPlanState(w.root, PD).notes["01-02"].notes[0].change, "follow the new range", "the note waits until 01-02 is planned");
});

test("P21 W21 a same-wave path the target does not own is not a mark, and one it owns is planned again with only that note", async () => {
  const w = makeWorld();
  const rows = [{ id: "01-01", wave: 1 }, { id: "01-02", wave: 1 }];
  const overrides = {
    "plan-01-02": () => {
      w.write(`${PD}/01-02-PLAN.md`, planText("01-02", { wave: 1 }));
      return { marker: "## PLANNING COMPLETE", plan_changes: [
        { plan: "01-01", path: "src/01-01/nav.dart", change: "add the method" },
        { plan: "01-01", path: "src/other.js", change: "not its file" },
      ] };
    },
  };
  const r = await runScript("gsd-plan", { root: w.root, gsd: w.gsd, args: { phaseDir: PD, planReview: false }, agent: plannerResponder(w, { rows, overrides }) });
  assert.equal(r.result.status, "planned", JSON.stringify(r.result));
  const calls = planCalls(r, "01-01");
  assert.equal(calls.length, 2, labels(r).join(", "));
  assert.match(calls[1].prompt, /re-plan request of plan-01-02: add the method/);
  assert.doesNotMatch(calls[1].prompt, /not its file/);
  assert.ok(r.logs.some((l) => /src\/other\.js is not in its owns/.test(l)), r.logs.join("\n"));
});
