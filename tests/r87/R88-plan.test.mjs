// Kit feedback #88 (composition): gsd-plan honours a stop request between checker rounds, where the round's revision is
// recorded; the run ends paused with its answer (rerun with the same args), and the rerun keeps the recorded plans. No stop
// request changes nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { runScript } from "../gsd-flows/host.mjs";
import { makeWorld, PHASE_DIR, plannerResponder } from "../gsd-flows/world.mjs";

const RUN = "wf_20261024-110000_r88p";
const plan = (w, { args = {}, overrides = {}, runId = RUN } = {}) => runScript("gsd-plan", { root: w.root, runId, args: { phaseDir: PHASE_DIR, ...args }, gsd: w.gsd, agent: plannerResponder(w, { overrides }) });
const requestStop = (w, runId = RUN) => w.write(`_workspace/_runs/${runId}/stop.json`, JSON.stringify({ at: "wave-boundary", requestedAt: "2026-10-24T11:00:00.000Z", reason: "kit update" }));
const labels = (r, prefix) => r.calls.map((c) => c.opts.label ?? "").filter((l) => l.startsWith(prefix));

test("R88 gsd-plan pauses between checker rounds once the round's revisions are recorded; a rerun checks again and plans", async () => {
  const w = makeWorld();
  let first = true;
  const blocker = { plan: "01-01", dimension: "scope_sanity", severity: "blocker", required_property: "scope_sanity", description: "01-01 too wide" };
  const overrides = { "checker-": () => {
    if (!first) return { issues: [] };
    first = false;
    requestStop(w);
    return { issues: [blocker] };
  } };
  const r = await plan(w, { overrides });
  assert.equal(r.result.status, "paused", JSON.stringify(r.result));
  assert.equal(r.result.stage, "Checker");
  assert.deepEqual(r.result.pausedAt, { by: "stop-request", round: 2 });
  assert.equal(labels(r, "checker-").length, 1);
  assert.equal(r.result.answer.verb, "rerun");
  assert.match(r.result.answer.command, /workflow --name gsd-plan .*\(same args\)/);
  assert.equal(labels(r, "revise-").length, 1, "the round's revision ran and was recorded before the pause");

  const again = await plan(w, { overrides, runId: "wf_20261024-110500_r88r" });
  assert.equal(again.result.status, "planned", JSON.stringify(again.result));
  assert.deepEqual(labels(again, "planner"), [], "the plans are kept");
});

test("R88 gsd-plan without a stop request plans as before", async () => {
  const w = makeWorld();
  const r = await plan(w);
  assert.equal(r.result.status, "planned", JSON.stringify(r.result));
  assert.equal(r.result.pausedAt, undefined);
  assert.equal(r.shells.filter((s) => s.argv[2] === "stop-requested").length, 0, "a check that passes at once has no later round to pause before");
});
