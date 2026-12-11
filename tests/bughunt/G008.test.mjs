// Bug-hunt G008 (gsd-plan): a checker revision that returns nothing is a failed call. It is not a finished revision (the
// plans are not recorded as revised), and the owner gets no stall options for a planner that never answered.
import assert from "node:assert/strict";
import test from "node:test";
import { NULL, runScript } from "../gsd-flows/host.mjs";
import { makeWorld, PHASE_DIR, plannerResponder } from "../gsd-flows/world.mjs";

const plan = (w, args = {}, overrides = {}) => runScript("gsd-plan", { root: w.root, args: { phaseDir: PHASE_DIR, ...args }, gsd: w.gsd, agent: plannerResponder(w, { overrides }) });
const labels = (r) => r.calls.map((c) => c.opts.label);
const recordsOf = (r, key) => r.gsd.callsOf("revisions record").filter((c) => c.argv.includes(key)).length;

test("G008 a plan revision that returns nothing fails the checker loop with its reason and is never recorded as revised", async () => {
  const one = { issues: [{ plan: "01-01", severity: "blocker", description: "c1" }] };
  const r = await plan(makeWorld(), { maxCheckIterations: 3 }, { "checker-": () => one, "revise-": () => NULL("agent timeout") });
  assert.equal(r.result.status, "failed");
  assert.match(r.result.reason, /planner revision \(checker iteration 1\): agent timeout/);
  assert.equal(labels(r).filter((l) => l.startsWith("checker-")).length, 1);
  assert.equal(labels(r).some((l) => l.startsWith("fix-")), false);
  assert.equal(recordsOf(r, "plans"), 1, "only the planning-stage record; the unreturned revision is not recorded");
});
