// Kit feedback 128 and 129: worktree agents must not write the main checkout, and a detached permission must not kill the turn.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadKitConfig } from "../../ship/.agents/harness/config.mjs";
import { outsideWorktreeMessage } from "../../ship/.agents/harness/files/worktree.mjs";
import { DETACHED_PERMISSION_DENY, MAX_TOOL_PERMISSIONS_DENIED } from "../../ship/.agents/harness/paseo-client/index.mjs";
import { classifyDrift } from "../../ship/.agents/harness/workflow/checkout.mjs";
import { readJournal } from "../../ship/.agents/harness/workflow/journal.mjs";
import { runIoGuard } from "../../ship/.claude/hooks/io_guard.mjs";
import { createFakeClock } from "../fakes/fake-clock.mjs";
import { createFakeDaemon } from "../fakes/fake-daemon.mjs";
import { client, scratch } from "../files/helpers.mjs";
import { testEnv } from "../helpers/env.mjs";
import { connectFake } from "../helpers/run.mjs";
import { SHIP_DIR, makeTempDir } from "../helpers/temp.mjs";
import { writeTranscript, T } from "../hooks/helpers.mjs";
import { CALLER, meta, setup } from "../workflow/helpers.mjs";

const SEL = { provider: "circle-agent", model: "m1" };

test("R128 relative harness-files paths from a worktree agent land in the worktree, not the session cwd", () => {
  const main = scratch({ "a.txt": "main\n" });
  const wt = scratch({ "a.txt": "tree\n" });
  const c = client({ cwd: main.root, env: { PASEO_HARNESS_WORKTREE: wt.root } });
  const read = c.call("read_ranges", { ranges: [{ path: "a.txt" }] });
  assert.match(read.text, /tree/);
  assert.doesNotMatch(read.text, /^main$/m);
  const wrote = c.call("write_multiple_files", { files: [{ path: "b.txt", content: "from-agent\n" }] });
  assert.match(wrote.text, /wrote/);
  assert.equal(wt.read("b.txt"), "from-agent\n");
  assert.equal(main.exists("b.txt"), false);
  const plain = client({ cwd: main.root });
  plain.call("write_multiple_files", { files: [{ path: "c.txt", content: "cwd\n" }] });
  assert.equal(main.read("c.txt"), "cwd\n");
});

test("R128 a harness-files write outside the worktree is refused and names the worktree", () => {
  const main = scratch({ "a.txt": "main\n" });
  const wt = scratch({});
  const c = client({ cwd: main.root, env: { PASEO_HARNESS_WORKTREE: wt.root } });
  assert.throws(
    () => c.call("write_multiple_files", { files: [{ path: main.path("a.txt"), content: "nope\n" }] }),
    (e) => e.message === outsideWorktreeMessage(path.resolve(wt.root), main.path("a.txt")),
  );
  assert.equal(main.read("a.txt"), "main\n");
  assert.throws(
    () => c.call("edit_multiple_files", { files: [{ path: main.path("a.txt"), edits: [{ oldText: "main", newText: "NO" }] }] }),
    /refusing write outside the worktree/,
  );
  assert.equal(main.read("a.txt"), "main\n");
});

test("R128 the io guard denies a native write outside the worktree with the same message", async () => {
  const main = makeTempDir("r128 main ");
  const wt = makeTempDir("r128 wt ");
  const env = { PASEO_HARNESS_ROOT: SHIP_DIR, PASEO_HARNESS_WORKTREE: wt };
  const outside = path.join(main, "leaked.txt");
  const denied = await runIoGuard({
    hook_event_name: "PreToolUse", session_id: "r128", tool_name: "Edit", cwd: main, tool_input: { file_path: outside },
  }, { env });
  assert.equal(denied.output.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(denied.output.hookSpecificOutput.permissionDecisionReason, outsideWorktreeMessage(path.resolve(wt), outside));
  const relative = await runIoGuard({
    hook_event_name: "PreToolUse", session_id: "r128b", tool_name: "Write", cwd: main, tool_input: { file_path: "leaked.txt", content: "x" },
  }, { env });
  assert.equal(relative.output.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(relative.output.hookSpecificOutput.permissionDecisionReason, outsideWorktreeMessage(path.resolve(wt), "leaked.txt"));
  const inside = await runIoGuard({
    hook_event_name: "PreToolUse", session_id: "r128c", tool_name: "Write", cwd: main,
    tool_input: { file_path: path.join(wt, "inside.txt"), content: "ok" },
  }, { env });
  assert.equal(inside, null);
  const notebook = await runIoGuard({
    hook_event_name: "PreToolUse", session_id: "r128d", tool_name: "NotebookEdit", cwd: main, tool_input: { notebook_path: outside },
  }, { env });
  assert.equal(notebook.output.hookSpecificOutput.permissionDecisionReason, outsideWorktreeMessage(path.resolve(wt), outside));
  const batch = await runIoGuard({
    hook_event_name: "PreToolUse", session_id: "r128e", tool_name: "mcp__harness-files__write_multiple_files", cwd: main,
    tool_input: { files: [{ path: "leaked.txt", content: "x" }] },
  }, { env });
  assert.equal(batch, null);
  const noted = writeTranscript(makeTempDir("r128 tr "), [T.prompt("p", `You work in the git worktree ${wt} (branch harness/a): edit files only there.`)]);
  const fromNote = await runIoGuard({
    hook_event_name: "PreToolUse", session_id: "r128f", transcript_path: noted, tool_name: "MultiEdit", cwd: main,
    tool_input: { file_path: outside, edits: [] },
  }, { env: { PASEO_HARNESS_ROOT: SHIP_DIR } });
  assert.equal(fromNote.output.hookSpecificOutput.permissionDecisionReason, outsideWorktreeMessage(path.resolve(wt), outside));
});

test("R128 a worktree agent may write its scratch dir (TMPDIR/TMP/TEMP) and nothing else outside the worktree", async () => {
  const main = scratch({ "a.txt": "main\n" });
  const wt = scratch({});
  const tmp = scratch({});
  const c = client({ cwd: main.root, env: { PASEO_HARNESS_WORKTREE: wt.root, TMPDIR: tmp.root } });
  c.call("write_multiple_files", { files: [{ path: tmp.path("log.txt"), content: "scratch\n" }] });
  assert.equal(tmp.read("log.txt"), "scratch\n");
  assert.throws(() => c.call("write_multiple_files", { files: [{ path: main.path("a.txt"), content: "nope\n" }] }), /refusing write outside the worktree/);
  const env = { PASEO_HARNESS_ROOT: SHIP_DIR, PASEO_HARNESS_WORKTREE: wt.root, TEMP: tmp.root };
  const ok = await runIoGuard({ hook_event_name: "PreToolUse", session_id: "r128s", tool_name: "Write", cwd: main.root, tool_input: { file_path: tmp.path("b.txt"), content: "x" } }, { env });
  assert.equal(ok, null);
  const denied = await runIoGuard({ hook_event_name: "PreToolUse", session_id: "r128t", tool_name: "Write", cwd: main.root, tool_input: { file_path: main.path("a.txt"), content: "x" } }, { env });
  assert.equal(denied.output.hookSpecificOutput.permissionDecision, "deny");
});

test("R128 drift ignores _workspace and another live run's worktree; the rest is possibly foreign when other runs are live", () => {
  const before = [];
  const after = [
    { code: "??", path: "leaked.txt" },
    { code: "??", path: "_workspace/noise.txt" },
    { code: "??", path: ".claude/worktrees/wf_20261025-091532_8b6f-1/x.txt" },
  ];
  const both = [".claude/worktrees/wf_20261025-091532_8b6f-1/x.txt", "leaked.txt"];
  // No other live run: the worktree path is not known to belong to one, so it is listed and not called foreign.
  assert.deepEqual(classifyDrift(before, after, { others: [] }), { files: both, possiblyForeign: [] });
  assert.deepEqual(classifyDrift(before, after, { others: ["wf_20261025-091532_8b6f"] }), { files: ["leaked.txt"], possiblyForeign: ["leaked.txt"] });
  assert.deepEqual(classifyDrift(before, after, { others: ["wf_20261025-091532_abcd"] }).files, both);
  assert.deepEqual(classifyDrift(before, after, { others: null }).possiblyForeign, both);
});

test("R128 a daemon that ignores the requested cwd is logged once per run", async () => {
  const s = setup({ git: true });
  const orig = s.fake.client.createAgent.bind(s.fake.client);
  s.fake.client.createAgent = async (options) => {
    const agent = await orig(options);
    s.fake.agents.get(agent.id).cwd = s.project.root;
    return { ...agent, cwd: s.project.root };
  };
  s.project.write("wf.js", `${meta()}await agent("a", { isolation: "worktree" }); await agent("b", { isolation: "worktree" });`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_cwd"]);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.out.filter((l) => l.includes("daemon placed agent in"));
  assert.equal(lines.length, 1, r.out.join("\n"));
  assert.match(lines[0], new RegExp(`log warning: daemon placed agent in ${s.project.root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, not .+wf_cwd-1`));
  const env = s.fake.callsOf("createAgent")[0].args[0].env;
  assert.ok(env.PASEO_HARNESS_WORKTREE.includes("wf_cwd-1"));
});

test("R128 a worktree agent that changes the main checkout is warned and named, and _workspace is not", async () => {
  const s = setup({ git: true });
  s.fake.setResponder(() => {
    fs.writeFileSync(path.join(s.project.root, "leaked.txt"), "x\n");
    fs.mkdirSync(path.join(s.project.root, "_workspace"), { recursive: true });
    fs.writeFileSync(path.join(s.project.root, "_workspace", "noise.txt"), "n\n");
    return [{ reply: "ok" }];
  });
  s.project.write("wf.js", `${meta()}return await agent("edit", { isolation: "worktree", detail: true, label: "edit" });`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_leak"]);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.out.some((l) => l === "log warning: main checkout changed while edit ran: leaked.txt"), r.out.join("\n"));
  assert.ok(!r.out.some((l) => l.includes("noise.txt")), r.out.join("\n"));
  const [entry] = readJournal(s.project.path("_workspace/_runs/wf_leak/journal.jsonl")).filter((e) => e.status === "ok");
  assert.deepEqual(entry.mainCheckout, { files: ["leaked.txt"], possiblyForeign: [] });
  const detail = JSON.parse(fs.readFileSync(s.project.path("_workspace/_runs/wf_leak/result.json"), "utf8"));
  assert.deepEqual(detail.mainCheckout, { files: ["leaked.txt"], possiblyForeign: [] });
});

test("R128 workflow agents get TMPDIR under the run dir, removed when the run ends done and kept when it fails", async () => {
  const ok = setup();
  ok.project.write("wf.js", `${meta()}await agent("a");`);
  const done = await ok.ph(["workflow", "--script", "wf.js", "--run-id", "wf_tmp"]);
  assert.equal(done.code, 0, done.stderr);
  const tmp = path.join(ok.project.root, "_workspace", "_runs", "wf_tmp", "tmp");
  const env = ok.fake.callsOf("createAgent")[0].args[0].env;
  assert.equal(env.TMPDIR, tmp);
  assert.equal(env.TMP, tmp);
  assert.equal(env.TEMP, tmp);
  assert.equal(fs.existsSync(tmp), false);
  const bad = setup();
  bad.project.write("wf.js", `${meta()}await agent("a"); throw new Error("boom");`);
  const failed = await bad.ph(["workflow", "--script", "wf.js", "--run-id", "wf_bad"]);
  assert.equal(failed.code, 2, failed.stderr);
  assert.equal(fs.existsSync(path.join(bad.project.root, "_workspace", "_runs", "wf_bad", "tmp")), true);
});

test("R128 spawn keeps a per-agent scratch dir; fanout --collect removes it after a reply", async () => {
  const spawned = setup();
  const spawn = await spawned.ph(["spawn", "--name", "solo", "--prompt", "hi"]);
  assert.equal(spawn.code, 0, spawn.stderr);
  const dir = path.join(spawned.project.root, "_workspace", "_scratch", "solo");
  const env = spawned.fake.callsOf("createAgent")[0].args[0].env;
  assert.equal(env.TMPDIR, dir);
  assert.equal(env.TMP, dir);
  assert.equal(env.TEMP, dir);
  assert.equal(fs.existsSync(dir), true);
  const collected = setup();
  collected.project.write("fan.txt", "=== one\nhello\n");
  const fan = await collected.ph(["fanout", "--file", "fan.txt", "--collect", "out"]);
  assert.equal(fan.code, 0, fan.stderr);
  assert.equal(collected.fake.callsOf("createAgent")[0].args[0].env.TMPDIR, path.join(collected.project.root, "_workspace", "_scratch", "one"));
  assert.equal(fs.existsSync(path.join(collected.project.root, "_workspace", "_scratch", "one")), false);
});

async function turn(responder) {
  const clock = createFakeClock();
  const fake = createFakeDaemon({ clock, responder });
  const session = await connectFake(fake, { env: testEnv({ PASEO_AGENT_ID: CALLER }), root: makeTempDir(), cfg: loadKitConfig(), clock });
  const agent = await session.createAgent({ sel: SEL, prompt: "go", title: "a", name: "a", swarm: "a" });
  return { fake, session, agent };
}

test("R128 a tool permission is denied and the turn continues; the bound stops it", async () => {
  const once = await turn(() => [{ permission: { name: "Bash" } }, { reply: "kept going" }]);
  assert.equal((await once.session.waitTurn(once.agent.id)).text, "kept going");
  const denied = once.fake.callsOf("respondToPermission");
  assert.equal(denied.length, 1);
  assert.deepEqual(denied[0].args[2], { behavior: "deny", message: DETACHED_PERMISSION_DENY });
  const steps = Array.from({ length: MAX_TOOL_PERMISSIONS_DENIED + 1 }, () => ({ permission: { name: "Bash" } }));
  steps.push({ reply: "never" });
  const bound = await turn(() => steps);
  await assert.rejects(bound.session.waitTurn(bound.agent.id), { message: "agent stopped: permission Bash was not granted" });
  assert.equal(bound.fake.callsOf("respondToPermission").length, MAX_TOOL_PERMISSIONS_DENIED);
});
