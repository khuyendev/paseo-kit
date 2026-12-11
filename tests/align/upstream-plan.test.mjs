// Upstream alignment of gsd-plan (owner 2026-12-11: "bỏ các cơ chế lập plan riêng của kit so với upstream luôn"): gsd-plan
// follows upstream plan-phase. One gsd-planner writes every plan of the phase and revises them for the checker; there is no
// outline, skeleton review, wiring stage, per-plan planner, re-plan mark, reallocation or phase lease. The revisions keys are
// research, plans, checked and handoff; the owner's decisions are planning inputs of the plans key.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { gsd, P1, plan as planFile, project } from "../gsd-core/fixture.mjs";
import { COMMAND_NAMES } from "../../ship/.agents/workflows/lib/gsd-flow.mjs";
import { GSD_ROLES, loadKitConfig } from "../../ship/.agents/harness/config.mjs";
import { verbHandlers } from "../../ship/.agents/harness/gsd/verbs.mjs";
import { SHIP_DIR } from "../helpers/temp.mjs";

const CONTEXT = "# Context\n\n<decisions>\n- **D-01:** keep it small\n</decisions>\n";
const world = () => project({ files: {
  [`${P1}/01-CONTEXT.md`]: CONTEXT,
  [`${P1}/01-01-PLAN.md`]: planFile({ id: "01", files: "[src/a.js]", owns: "[\"Path:src/a.js\"]" }),
  [`${P1}/01-02-PLAN.md`]: planFile({ id: "02", wave: 2, depends: "[01-01]", files: "[src/b.js]", owns: "[\"Path:src/b.js\"]", reqs: "[CORE-02]" }),
} });

test("the plans key holds the plan files and their inputs: a CONTEXT edit, a decision or a plan edit changes it", async () => {
  const p = world();
  assert.equal((await gsd(p, ["revisions", "record", "1", "plans", "--settings", "S"])).code, 0);
  assert.equal((await gsd(p, ["revisions", "check", "1", "plans", "--settings", "S"])).code, 0);
  await gsd(p, ["decide", "1", "--text", "the cache moves to phase 5"]);
  assert.deepEqual((await gsd(p, ["revisions", "check", "1", "plans", "--settings", "S"])).json.changed, ["decisions"]);
  await gsd(p, ["revisions", "record", "1", "plans", "--settings", "S"]);
  p.write(`${P1}/01-02-PLAN.md`, `${fs.readFileSync(path.join(p.root, P1, "01-02-PLAN.md"), "utf8")}\n`);
  assert.deepEqual((await gsd(p, ["revisions", "check", "1", "plans", "--settings", "S"])).json.changed, [`${P1}/01-02-PLAN.md`]);
  p.write(`${P1}/01-CONTEXT.md`, CONTEXT.replace("small", "smaller"));
  assert.ok((await gsd(p, ["revisions", "check", "1", "plans", "--settings", "S"])).json.changed.includes(`${P1}/01-CONTEXT.md`));
  for (const key of ["inputs", "freeze", "skeleton", "plan:01-01", "checkedbody"]) assert.notEqual((await gsd(p, ["revisions", "hash", "1", key])).code, 0, `${key} is no revisions key`);
});

test("ph gsd decide takes no --outline and needs no scope; --plans only names the plans it concerns", async () => {
  const p = world();
  const d = await gsd(p, ["decide", "1", "--text", "keep the api small"]);
  assert.equal(d.code, 0, JSON.stringify(d.json));
  assert.deepEqual([d.json.decision, d.json.plans, d.json.outline], ["D-02", [], undefined]);
  const named = await gsd(p, ["decide", "1", "--plans", "01-02", "--text", "01-02 keeps the old endpoint"]);
  assert.deepEqual(named.json.plans, ["01-02"]);
  assert.notEqual((await gsd(p, ["decide", "1", "--outline", "--text", "x"])).code, 0);
});

test("no kit-only planning mechanics are left: verbs, flow verbs, config keys, roles, agents, prompts and lenses", () => {
  for (const v of ["outline.parse", "outline.check", "owns.add", "owns.handover"]) assert.equal(Object.hasOwn(verbHandlers, v), false, v);
  for (const v of ["plan-run", "plan-mark", "plan-end", "plan-outline", "plan-checker", "plan-realloc", "plan-recheck", "plan-replan", "plan-replan-drain", "plan-changes", "plan-skeleton", "plan-linked", "plan-realloc-diff", "plan-replan-keep", "plan-streams-end", "plan-dependents", "plan-state"]) assert.equal(COMMAND_NAMES.includes(v), false, v);
  const gsdKeys = Object.keys(loadKitConfig().gsd);
  for (const k of ["skeleton_lanes", "max_skeleton_passes", "wiring", "plan_flow", "checker_reallocate", "checker_recheck"]) assert.equal(gsdKeys.includes(k), false, k);
  for (const r of ["outline", "skeleton_lane", "architect"]) assert.equal(GSD_ROLES.includes(r), false, r);
  const exists = (rel) => fs.existsSync(path.join(SHIP_DIR, rel));
  for (const rel of [".agents/agents/gsd-skeleton-reviewer.md", ".agents/workflows/lenses/fidelity.md", ".agents/workflows/lenses/integration.md", ".agents/workflows/lib/flow-plan-state.mjs", ".agents/harness/gsd/outline.mjs", ".agents/harness/gsd/manifest.mjs", ".agents/harness/gsd/owns.mjs"]) assert.equal(exists(rel), false, rel);
  for (const name of ["plan-outline", "plan-outline-fix", "plan-architect", "plan-write-wiring", "plan-skeleton-lane", "plan-skeleton-resolve", "plan-realloc", "plan-depcheck", "plan-join-resolve"]) assert.equal(exists(`.agents/workflows/prompts/${name}.md`), false, name);
  const script = fs.readFileSync(path.join(SHIP_DIR, ".agents/workflows/gsd-plan.js"), "utf8");
  for (const word of ["outline", "skeleton", "wiring", "realloc", "plan_changes", "replanPlans", "\"lock\""]) assert.equal(script.toLowerCase().includes(word.toLowerCase()), false, `gsd-plan.js mentions ${word}`);
});
