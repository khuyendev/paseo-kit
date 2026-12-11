// Audit 2026-12-11 safety fixes: a reused runner pid is never killed, stopped or resumed over (H-5, H-8), a busy lock on
// Windows waits (H-6), and a dot-only agent name never names the folder fanout --collect removes (H-7).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { withFileLock } from "../../ship/.agents/harness/gsd/common.mjs";
import { runnerAlive } from "../../ship/.agents/harness/lib/proc.mjs";
import { checkBlockNames } from "../../ship/.agents/harness/runtime/fanout.mjs";
import { agentScratch, removeScratch, runScratch } from "../../ship/.agents/harness/runtime/scratch.mjs";
import { liveRunOf } from "../../ship/.claude/hooks/self_repair_guard.mjs";
import { assertExit } from "../helpers/assert.mjs";
import { makeTempDir } from "../helpers/temp.mjs";
import { setup } from "../ph/setup.mjs";

// A live child process that is not any run's runner: a run.json naming its pid with an old startedAt is a reused pid.
function bystander() {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
  return child;
}
const OLD_START = "2020-01-01T00:00:00.000Z";
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("H-5 runnerAlive: a pid started long after the run began is a reused pid; one started before it is the runner", () => {
  const child = bystander();
  try {
    assert.equal(runnerAlive({ pid: child.pid, startedAt: OLD_START }), false);
    assert.equal(runnerAlive({ pid: child.pid, startedAt: new Date(Date.now() + 60000).toISOString() }), true);
    assert.equal(runnerAlive({ pid: child.pid }), true, "no startedAt: a live pid stays live");
    assert.equal(runnerAlive({ pid: 0, startedAt: OLD_START }), false);
  } finally {
    child.kill();
  }
});

test("H-5 archive --run never kills a process that reused the dead runner's pid", async () => {
  const s = setup();
  const child = bystander();
  const id = "wf_20200101-000000_reuse";
  try {
    s.project.writeJson(`_workspace/_runs/${id}/run.json`, { runId: id, status: "running", pid: child.pid, startedAt: OLD_START, adopted: [] });
    const r = await s.ph(["archive", "--run", id]);
    assertExit(r, 0);
    assert.ok(!r.out.some((l) => l.startsWith("stopped runner pid")), r.out.join("\n"));
    assert.equal(alive(child.pid), true, "the bystander process is still running");
    assert.equal(s.project.readJson(`_workspace/_runs/${id}/run.json`).status, "stopped");
  } finally {
    child.kill();
  }
});

test("H-5 workflow stop calls a run whose pid was reused gone; H-8 resume refuses a source run whose runner is live", async () => {
  const s = setup();
  const child = bystander();
  try {
    const dead = "wf_20200101-000000_dead";
    s.project.writeJson(`_workspace/_runs/${dead}/run.json`, { runId: dead, status: "running", pid: child.pid, startedAt: OLD_START });
    const stop = await s.ph(["workflow", "stop", dead]);
    assert.equal(stop.code, 1);
    assert.match(stop.stderr, /the runner of wf_20200101-000000_dead .* is gone/);
    assert.equal(fs.existsSync(s.project.path(`_workspace/_runs/${dead}/stop.json`)), false);

    const live = "wf_20261211-000000_live";
    s.project.writeJson(`_workspace/_runs/${live}/run.json`, { runId: live, status: "running", pid: child.pid, startedAt: new Date(Date.now() + 60000).toISOString() });
    const resume = await s.ph(["workflow", "--resume", live]);
    assert.equal(resume.code, 1);
    assert.match(resume.stderr, /run wf_20261211-000000_live is still running \(runner pid \d+\)/);
    assert.equal(alive(child.pid), true);
  } finally {
    child.kill();
  }
});

test("H-5 the self-repair guard does not see a crashed run whose pid was reused as live", () => {
  const root = makeTempDir("paseo kit h5 guard ");
  const dir = path.join(root, "_workspace", "_runs", "wf_a");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify({ runId: "wf_a", status: "running", pid: 4242 }));
  const deps = { runsRel: "_workspace/_runs", runFile: "run.json", readJsonIf: (f) => JSON.parse(fs.readFileSync(f, "utf8")), pidAlive: () => true };
  assert.deepEqual(liveRunOf(root, deps), { runId: "wf_a", pid: 4242 });
  assert.equal(liveRunOf(root, { ...deps, isRunner: () => false }), null);
});

test("H-6 a lock held through a Windows delete-pending error is waited for, not failed", { skip: process.platform !== "win32" && "Windows error codes" }, () => {
  const dir = makeTempDir("paseo kit h6 ");
  const lock = path.join(dir, "git-writer.lock");
  const real = fs.writeFileSync;
  let busy = 2;
  fs.writeFileSync = function (file, ...rest) {
    if (file === lock && busy > 0) {
      busy--;
      throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
    }
    return real.call(this, file, ...rest);
  };
  try {
    assert.equal(withFileLock(lock, () => "done"), "done");
    assert.equal(busy, 0);
    assert.equal(fs.existsSync(lock), false);
  } finally {
    fs.writeFileSync = real;
  }
});

test("H-7 a dot-only block or agent name is refused; removeScratch removes only scratch folders", () => {
  for (const name of ["..", ".", "..."]) {
    assert.throws(() => checkBlockNames([{ name }]), /is not a usable file name/);
    assert.throws(() => agentScratch("C:/proj", name), /cannot name a scratch folder/);
  }
  const root = makeTempDir("paseo kit h7 ");
  const workspace = path.join(root, "_workspace");
  const scratch = agentScratch(root, "a");
  fs.mkdirSync(scratch, { recursive: true });
  fs.writeFileSync(path.join(workspace, "keep.txt"), "x");
  assert.throws(() => removeScratch(workspace), /not a scratch folder/);
  assert.throws(() => removeScratch(path.join(workspace, "_scratch")), /not a scratch folder/);
  removeScratch(scratch);
  assert.equal(fs.existsSync(scratch), false);
  const run = runScratch(path.join(workspace, "_runs", "wf_x"));
  fs.mkdirSync(run, { recursive: true });
  removeScratch(run);
  assert.equal(fs.existsSync(run), false);
  assert.equal(fs.readFileSync(path.join(workspace, "keep.txt"), "utf8"), "x");
});
