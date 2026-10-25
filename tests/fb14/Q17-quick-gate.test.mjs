// Kit feedback W17 (Q17): a quick run gates like execute, then commits the code it changed.
// A green gate is one code commit and the docs commit, done. A red gate fix-rounds, then needs-owner
// with the uncommitted files named, never done. A resume replays finished agent calls.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { Killed, runScript } from "../gsd-flows/host.mjs";
import { makeWorld } from "../gsd-flows/world.mjs";
import { dieOnce, journal } from "../r87/RE-journal.mjs";

const Q = ".planning/quick/261025-001-oracle";
const ID = "261025-001";
const PLAN = `${Q}/${ID}-PLAN.md`;
const SUMMARY = `${Q}/${ID}-SUMMARY.md`;
const CHECK = "const fs=require('fs');process.exit(fs.readFileSync('src/a.js','utf8').includes('FAIL')?1:0)\n";

const plan = (command) => `---\nowns: ["Path:src/a.js"]\n---\n<tasks><task><name>t</name><automated>${command}</automated></task></tasks>\n`;

function world({ rounds = 4, docs = false, code = "per-plan", files = {} } = {}) {
  return makeWorld({
    passCommands: true,
    files: { ".planning/ROADMAP.md": "# R\n", "src/a.js": "start\n", ...files },
    overlay: { gsd: { max_verify_rounds: rounds, commit_policy: { docs, code } } },
  });
}

// The fake commit verb records nothing in git. This one does, so the test can see the commits.
function realCommit(root) {
  return (argv) => {
    const msg = argv[0];
    let mode = null;
    const files = [];
    const removed = [];
    for (const a of argv.slice(1)) {
      if (a === "--files") { mode = "f"; continue; }
      if (a === "--files-removed") { mode = "r"; continue; }
      if (String(a).startsWith("--")) { mode = null; continue; }
      if (mode === "f") files.push(a);
      else if (mode === "r") removed.push(a);
    }
    const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (files.length && git(["add", "--", ...files]).status !== 0) return { code: 1, json: { committed: false, error: "add failed" } };
    if (removed.length && git(["rm", "-q", "--", ...removed]).status !== 0) return { code: 1, json: { committed: false, error: "rm failed" } };
    const c = git(["commit", "-q", "-m", msg, "--", ...files, ...removed]);
    if (c.status !== 0) return { code: 1, json: { committed: false, error: (c.stderr || c.stdout || "commit failed").trim() } };
    return { committed: true, hash: git(["rev-parse", "HEAD"]).stdout.trim() };
  };
}

const git = (root, args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.trim();

test("Q17 a green gate commits the plan's code once, then the docs, and is done", async () => {
  const w = world({ docs: true, code: "per-plan" });
  w.gsd.on("commit", realCommit(w.root));
  const r = await runScript("gsd-quick", {
    root: w.root, gsd: w.gsd, args: { description: "add an oracle", dir: Q },
    agent: (p, o) => {
      if (/Write ONE plan/.test(p)) { w.write(PLAN, plan("cmd: node -v")); return { marker: "PLANNING COMPLETE" }; }
      if (o.label === "quick-exec") { w.write("src/a.js", "oracle\n"); w.write(SUMMARY, "summary\n"); return { taskResults: [{ task: "1", status: "implemented" }] }; }
      return null;
    },
  });
  assert.equal(r.result.status, "done", JSON.stringify(r.result));
  assert.match(r.result.evidence, /^\.planning\/quick\/261025-001-oracle\/evidence\/quick-261025-001-\d+\.json$/);
  assert.match(r.result.commit, /^[0-9a-f]{40}$/);
  assert.match(r.result.docsCommit, /^[0-9a-f]{40}$/);
  const subjects = git(w.root, ["log", "--format=%s", "-2"]).split(/\r?\n/);
  assert.match(subjects[0], /^docs\(quick-261025-001\): add an oracle$/);
  assert.equal(subjects[1], "feat(261025-001): add an oracle");
  const files = git(w.root, ["show", "--name-only", "--format=", r.result.commit]).split(/\r?\n/).filter(Boolean);
  assert.deepEqual(files, ["src/a.js"]);
  assert.equal(git(w.root, ["status", "--porcelain", "--", "src/a.js"]), "");
  assert.equal(r.calls.filter((c) => String(c.opts.label).startsWith("quick-gate-fix")).length, 0);
});

test("Q17 a red gate fix-rounds, then needs-owner names the failures and the uncommitted files", async () => {
  const w = world({ rounds: 2, files: { "check.js": CHECK } });
  const r = await runScript("gsd-quick", {
    root: w.root, gsd: w.gsd, args: { description: "add an oracle", dir: Q },
    agent: (p, o) => {
      if (/Write ONE plan/.test(p)) { w.write(PLAN, plan("cmd: node check.js")); return { marker: "PLANNING COMPLETE" }; }
      if (o.label === "quick-exec") { w.write("src/a.js", "FAIL\n"); w.write(SUMMARY, "summary\n"); return { taskResults: [{ task: "1", status: "implemented" }] }; }
      if (String(o.label).startsWith("quick-gate-fix")) return { taskResults: [{ task: "1", status: "implemented" }] };
      return null;
    },
  });
  assert.equal(r.result.status, "needs-owner", JSON.stringify(r.result));
  assert.equal(r.result.stage, "Gate");
  assert.equal(r.result.answer.verb, "fix-and-rerun");
  assert.ok(r.result.failures.length > 0, JSON.stringify(r.result.failures));
  assert.ok(r.result.uncommitted.includes("src/a.js"), JSON.stringify(r.result.uncommitted));
  assert.match(r.result.reason, /src\/a\.js/);
  assert.equal(r.calls.filter((c) => String(c.opts.label).startsWith("quick-gate-fix")).length, 2);
  assert.equal(w.gsd.callsOf("commit").length, 0);
  assert.match(git(w.root, ["status", "--porcelain", "--", "src/a.js"]), /src\/a\.js/);
});

test("Q17 resume replays the finished planner and executor, then the fixer continues", async () => {
  const w = world({ files: { "check.js": CHECK } });
  const die = dieOnce("fixer");
  const agent = (p, o) => {
    if (/Write ONE plan/.test(p)) { w.write(PLAN, plan("cmd: node check.js")); return { marker: "PLANNING COMPLETE" }; }
    if (o.label === "quick-exec") { w.write("src/a.js", "FAIL\n"); w.write(SUMMARY, "summary\n"); return { taskResults: [{ task: "1", status: "implemented" }] }; }
    if (String(o.label).startsWith("quick-gate-fix")) {
      die();
      w.write("src/a.js", "ok\n");
      return { taskResults: [{ task: "1", status: "implemented" }] };
    }
    return null;
  };
  const j = journal();
  const firstWrap = j.wrap(agent, false);
  let died = null;
  try {
    await runScript("gsd-quick", { root: w.root, gsd: w.gsd, args: { description: "add an oracle", dir: Q }, agent: firstWrap.fn });
  } catch (e) {
    if (!(e instanceof Killed)) throw e;
    died = e;
  }
  assert.match(died?.message ?? "", /killed at fixer/);
  const again = j.wrap(agent, true);
  const r = await runScript("gsd-quick", { root: w.root, gsd: w.gsd, args: { description: "add an oracle", dir: Q }, agent: again.fn });
  assert.equal(r.result.status, "done", JSON.stringify(r.result));
  assert.equal(again.calls.find((c) => c.label === "quick-plan").hit, true);
  assert.equal(again.calls.find((c) => c.label === "quick-exec").hit, true);
  assert.equal(again.calls.find((c) => c.label === "quick-gate-fix-1").hit, false);
  assert.equal(r.calls.filter((c) => c.opts.label === "quick-plan").length, 1);
});

test("Q17 a rerun after the gate stop rejoins the gate and does not rewrite the plan", async () => {
  const w = world({ rounds: 1, files: { "check.js": CHECK } });
  const first = await runScript("gsd-quick", {
    root: w.root, gsd: w.gsd, args: { description: "add an oracle", dir: Q }, runId: "wf_quick_A",
    agent: (p, o) => {
      if (/Write ONE plan/.test(p)) { w.write(PLAN, plan("cmd: node check.js")); return { marker: "PLANNING COMPLETE" }; }
      if (o.label === "quick-exec") { w.write("src/a.js", "FAIL\n"); w.write(SUMMARY, "summary\n"); return { taskResults: [{ task: "1", status: "implemented" }] }; }
      if (String(o.label).startsWith("quick-gate-fix")) return { taskResults: [{ task: "1", status: "implemented" }] };
      return null;
    },
  });
  assert.equal(first.result.status, "needs-owner");
  const kept = w.read(PLAN);
  const second = await runScript("gsd-quick", {
    root: w.root, gsd: w.gsd, args: { description: "add an oracle", dir: Q }, runId: "wf_quick_B",
    agent: (_p, o) => {
      if (String(o.label).startsWith("quick-gate-fix")) { w.write("src/a.js", "ok\n"); return { taskResults: [{ task: "1", status: "implemented" }] }; }
      return null;
    },
  });
  assert.equal(second.result.status, "done", JSON.stringify(second.result));
  assert.equal(second.calls.some((c) => c.opts.label === "quick-plan" || c.opts.label === "quick-exec"), false);
  assert.equal(w.read(PLAN), kept);
});
