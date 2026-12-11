// O64 (kit feedback 64) on the O66A graph schedule: the graph schedule records its halts, red checks and suites and fix calls
// per plan and commit batch. Measurement only.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { runScript } from "../gsd-flows/host.mjs";
import { executor, makeExecWorld, task } from "../gsd-flows/exec-world.mjs";
import { PHASE_DIR as PD } from "../gsd-flows/world.mjs";

const RUN = "wf_20261020-120000_ab12";
const NODE = process.execPath;
const record = (w, name) => JSON.parse(w.read(`${PD}/prereview/${name}.json`));

// The suite fails while fail.flag exists and names the file written in it.
const FLAG_TEST = [NODE, "-e", "const fs=require('fs');if(fs.existsSync('fail.flag')){console.log('error '+fs.readFileSync('fail.flag','utf8').trim());process.exit(1)}"];
const flagCommands = { build: [NODE, "-e", "process.exit(0)"], test: FLAG_TEST, build_timeout_s: 30, test_timeout_s: 30, gates: [], verify: {} };

test("O64 graph schedule: halts, the red suite of a commit batch and its fix calls are recorded per plan with their cause", async () => {
  const w = makeExecWorld({ waves: [[task("01-01"), task("01-02")]], overlay: { gsd: { execute_schedule: "graph" }, adapter: { commands: flagCommands } } });
  const run = executor(w);
  const r = await runScript("gsd-execute", { root: w.root, args: { phaseDir: PD }, gsd: w.gsd, agent: executor(w, {
    "exec-01-01": async (...x) => { await run(...x); w.write("fail.flag", "src/01-01/impl.js"); return { taskResults: [{ task: "1", status: "implemented" }], deviations: [], requests: [] }; },
    "exec-01-02": async (...x) => ({ ...(await run(...x)), taskResults: [{ task: "1", status: "partial" }], deviations: [{ rule: 4, note: "Api.load does not exist" }], plan_defects: [{ kind: "wrong-api", evidence: "Api.load" }] }),
    "fix-01-01": () => { fs.rmSync(path.join(w.root, "fail.flag"), { force: true }); return { taskResults: [], plan_defects: [{ kind: "missing-dependency", evidence: "pkg" }] }; },
  }) });
  assert.equal(r.result.schedule, "graph", JSON.stringify(r.result));
  assert.deepEqual(r.result.committed, ["01-01"], JSON.stringify(r.result));
  const ev = record(w, `execute-${RUN}`).events;
  const halt = ev.find((e) => e.kind === "halt");
  assert.deepEqual([halt.plan, halt.cause, halt.defects.map((d) => d.kind)], ["01-02", "plan", ["wrong-api"]]);
  const fix = ev.find((e) => e.kind === "fix-round");
  assert.deepEqual([fix.wave, fix.plan, fix.cause, fix.defects.map((d) => d.kind)], ["join", "01-01", "plan", ["missing-dependency"]]);
  const red = ev.find((e) => e.kind === "gate-failure");
  assert.deepEqual([red.wave, red.plans, red.cause], ["join", ["01-01"], "plan"]);
  assert.match(red.label, /the suite before the commit of 01-01/);
});
