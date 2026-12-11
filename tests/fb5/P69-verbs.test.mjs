// Kit feedback #69 (P69): gsd.files_per_plan (the checker's Files/plan lines) and the tracer flag of `check owns`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { SHIP_DIR, makeTempProject } from "../helpers/temp.mjs";
import { loadConfig } from "../../ship/.agents/harness/config.mjs";
import { validateAgainstSchema } from "../../ship/.agents/harness/lib/config-schema.mjs";
import { P1, gsd, plan, project } from "../gsd-core/fixture.mjs";

test("P69 gsd.files_per_plan defaults to null, takes {warning, blocker} and rejects anything else", () => {
  const { _notes, ...defaults } = JSON.parse(fs.readFileSync(path.join(SHIP_DIR, ".agents", "harness.defaults.json"), "utf8"));
  assert.equal(defaults.gsd.files_per_plan, null);
  const set = (gsdPart) => validateAgainstSchema({ ...defaults, gsd: { ...defaults.gsd, ...gsdPart } });
  assert.doesNotThrow(() => set({ files_per_plan: { warning: 20, blocker: 30 } }));
  assert.throws(() => set({ files_per_plan: { warning: 20 } }), /files_per_plan/);
  assert.throws(() => set({ files_per_plan: { warning: 0, blocker: 3 } }), /files_per_plan/);
  // Retired with the outline stage (owner 2026-12-11): the merged config has no such keys.
  assert.throws(() => set({ checker_reallocate: 1 }), /checker_reallocate: unknown key/);
});

test("P69 check owns: the lines follow gsd.files_per_plan and every plan says whether it is a tracer plan", async () => {
  const tracerTask = `<task type="tracer">\n  <name>Slice</name>\n  <files>src/a.js</files>\n  <action>Write it</action>\n  <verify>\n    <automated>cmd: node src/a.js</automated>\n    <fails_when>exits non-zero</fails_when>\n  </verify>\n  <done>works</done>\n</task>`;
  const files = { [`${P1}/01-01-PLAN.md`]: plan({ id: "01", tasks: tracerTask }), [`${P1}/01-02-PLAN.md`]: plan({ id: "02", files: "[src/b.js]", owns: "[\"Path:src/b.js\"]" }) };
  const r = await gsd(project({ files, overlay: { gsd: { files_per_plan: { warning: 5, blocker: 8 } } } }), ["check", "owns", "1"]);
  assert.deepEqual(r.json.files_per_plan, { warning: 5, blocker: 8 });
  assert.deepEqual(r.json.plans.map((x) => [x.id, x.tracer]), [["01-01", true], ["01-02", false]]);
  const d = await gsd(project({ files }), ["check", "owns", "1"]);
  assert.deepEqual(d.json.files_per_plan, { warning: 10, blocker: 15 });
});

test("P69 config: gsd.files_per_plan reaches the harness config from the overlay", () => {
  const p = makeTempProject({ git: false, overlay: { gsd: { files_per_plan: { warning: 7, blocker: 9 } } } });
  assert.deepEqual(loadConfig(p.root).gsd.files_per_plan, { warning: 7, blocker: 9 });
});
