// THIN.md item 4 for gsd-plan (TP, kit feedback 87). The 700-line budget of THIN.md is not reached with full parity (the stage
// note says why); this test holds what stage 2 reached so the composition does not grow back, and that it keeps no copy of a
// planning verb's logic. The 700-line test of TI-budget.test.mjs stays skipped until the budget is reached.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { compositionBudget, WORKFLOWS_DIR } from "./budget.mjs";

// gsd-plan.js after it follows upstream plan-phase with one planner (owner 2026-12-11; 941 lines before, 1549 on thin/TI).
const GSD_PLAN_CEILING = 400;

test("TP gsd-plan.js stays within the stage-2 ceiling and defines no engine helper", () => {
  const { lines, helperDefinitions } = compositionBudget("gsd-plan.js");
  assert.ok(lines <= GSD_PLAN_CEILING, `gsd-plan.js has ${lines} lines; the stage-2 ceiling is ${GSD_PLAN_CEILING}`);
  assert.deepEqual(helperDefinitions, []);
});

test("TP gsd-plan.js keeps no copy of the planning verbs: schemas, lens texts, issue book, probe and recheck logic", () => {
  const src = fs.readFileSync(path.join(WORKFLOWS_DIR, "gsd-plan.js"), "utf8");
  for (const [what, re] of [
    ["an agent schema", /type: "object", properties:/],
    ["the lens text", /Follow the lens text in/],
    ["the check counting", /function sevOf|const dimensionOf/],
    ["the Files/plan probe", /function filesPerPlanProbes|lists \$\{n\} files in files_modified/],
    ["the linked-plan search", /const reaches = /],
    ["an argument check", /must be an integer 1\.\.3/],
    ["a planning-context block", /<planning_context>|<revision_context>|<specless_edges>/],
  ]) assert.doesNotMatch(src, re, `gsd-plan.js still has ${what}`);
  for (const verb of ["plan-args", "plan-prompt", "plan-probes", "plan-round", "plan-force", "plan-validation"]) assert.ok(src.includes(`"${verb}"`), `gsd-plan.js calls ${verb}`);
});
