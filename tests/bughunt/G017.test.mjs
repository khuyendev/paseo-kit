// G017: a plan or review reuse key covers the effective workflow and review settings, not only the files it hashes.
import assert from "node:assert/strict";
import test from "node:test";
import { P1, gsd, project } from "../gsd-core/fixture.mjs";
import { runScript } from "../gsd-flows/host.mjs";
import { makeWorld, PHASE_DIR, plannerResponder } from "../gsd-flows/world.mjs";

const plan = (w, args = {}) => runScript("gsd-plan", { root: w.root, args: { phaseDir: PHASE_DIR, ...args }, gsd: w.gsd, agent: plannerResponder(w) });
const labels = (r) => r.calls.map((c) => c.opts.label);
const skeletonLabels = (r) => labels(r).filter((l) => l.startsWith("skeleton-"));

test("G017 a changed settings digest changes the plans and checked keys; the same digest keeps them", async () => {
  const p = project({ files: { [`${P1}/01-CONTEXT.md`]: "<decisions></decisions>", "src/a.js": "1" } });
  for (const key of ["plans", "checked"]) {
    await gsd(p, ["revisions", "record", "1", key, "--settings", "s1"]);
    const same = await gsd(p, ["revisions", "check", "1", key, "--settings", "s1"]);
    assert.deepEqual([same.code, same.json.status], [0, "same"]);
    const changed = await gsd(p, ["revisions", "check", "1", key, "--settings", "s2"]);
    assert.deepEqual([changed.code, changed.json.status], [1, "changed"], "a config-only change invalidates the key");
  }
  const research = await gsd(p, ["revisions", "hash", "1", "research"]);
  assert.equal(research.code, 0, "research takes no settings digest");
});

test("G017 a checker role change reruns only the checker's judgment; a planner role change reruns nothing", async () => {
  const w = makeWorld();
  assert.equal((await plan(w)).result.status, "planned");
  assert.deepEqual(labels(await plan(w)), [], "unchanged plans and a passed check are kept");
  const checker = await plan(w, { roles: { checker: { model: "checker-model" } } });
  assert.deepEqual(labels(checker), ["checker-1"], "a checker change keeps the plans and reruns the checker");
  // Role overrides are per run: the checker override is repeated, or its effective role would revert and rerun the checker.
  // Kit feedback W20: a planner's model is how a plan was written; upstream keeps a written plan, so nothing is planned again.
  const planner = await plan(w, { roles: { checker: { model: "checker-model" }, planner: { model: "planner-model" } } });
  assert.deepEqual(labels(planner), [], "a planner change reruns neither the planner nor the checker");
});
