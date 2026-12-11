// Fix F40 (kit-feedback 40, 48): a revision check names the part of the key that changed. Item 48's wave headers are already
// left out of the ROADMAP part (G053 covers that).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { P1, ROADMAP, gsd, project } from "../gsd-core/fixture.mjs";

const check = (p, key, ...more) => gsd(p, ["revisions", "check", "1", key, ...more]);

test("F40 a changed input is named: the check lists the file of the key that differs", async () => {
  const p = project({ files: { [`${P1}/01-CONTEXT.md`]: "<decisions></decisions>\n" } });
  await gsd(p, ["revisions", "record", "1", "plans"]);
  p.write(`${P1}/01-CONTEXT.md`, "<decisions>\n- **D-01:** changed\n</decisions>\n");
  const r = await check(p, "plans");
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.changed, [`${P1}/01-CONTEXT.md`]);
});

test("F40 a changed goal of this phase and a changed settings digest are named; another phase's goal is not", async () => {
  const p = project({ files: { [`${P1}/01-CONTEXT.md`]: "<decisions></decisions>\n" } });
  await gsd(p, ["revisions", "record", "1", "research", "--settings", "s1"]);
  p.write(".planning/ROADMAP.md", ROADMAP.replace("**Goal**: Api works", "**Goal**: Api works fast"));
  assert.equal((await check(p, "research", "--settings", "s1")).code, 0, "another phase's goal");
  p.write(".planning/ROADMAP.md", ROADMAP.replace("**Goal**: Core works", "**Goal**: Core works fast"));
  const r = await check(p, "research", "--settings", "s2");
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.changed, ["roadmap", "settings"]);
});

test("F40 a record written before the parts were kept names no input rather than a wrong one", async () => {
  const p = project({ files: { [`${P1}/01-CONTEXT.md`]: "<decisions></decisions>\n" } });
  await gsd(p, ["revisions", "record", "1", "plans"]);
  const file = path.join(p.root, P1, "revisions.json");
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const k of Object.values(data.keys)) delete k.parts;
  fs.writeFileSync(file, JSON.stringify(data));
  p.write(`${P1}/01-CONTEXT.md`, "<decisions>\n- **D-01:** changed\n</decisions>\n");
  const r = await check(p, "plans");
  assert.equal(r.code, 1);
  assert.equal(r.json.changed, null);
});
