// Owner 2026-11-03: Paseo keeps archived agent records forever and reads every record at startup; past the open-file
// limit it drops records (getpaseo/paseo#8629) and their workspaces open empty. ph deletes an agent whose reply it
// journaled or collected, archives a failed one, and deletes this project's kit-started agents (label harness.name and
// harness.root, or a cwd inside the root) archived longer than archived_agent_retention_days (audit H-3: never another
// project's).
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { readJournal } from "../../ship/.agents/harness/workflow/journal.mjs";
import { assertExit } from "../helpers/assert.mjs";
import { addSub, setup as phSetup } from "../ph/setup.mjs";
import { meta, setup as wfSetup } from "../workflow/helpers.mjs";

// Four denied permissions stop the agent: the call ends null (G131).
const PERM_STOP = [{ permission: { name: "Bash" } }, { permission: { name: "Bash" } }, { permission: { name: "Bash" } }, { permission: { name: "Bash" } }];
const ids = (fake, method) => fake.callsOf(method).map((c) => c.args[0]);
const journalOf = (s, runId) => readJournal(path.join(s.project.path(`_workspace/_runs/${runId}`), "journal.jsonl"));
// The first journal line of a call ("start") has no agent yet; the "created" and result lines carry it.
const agentOf = (s, runId, label) => journalOf(s, runId).find((e) => e.label === label && e.agentId)?.agentId;
// The fake clock starts at 2026-10-20T00:00Z; the default retention is 3 days.
const OLD = "2026-10-15T00:00:00.000Z";
const RECENT = "2026-10-18T00:00:00.000Z";

test("retention: a workflow call that returned is deleted; a failed call is archived, not deleted", async () => {
  const s = wfSetup({ responder: (a, text) => (text.includes("@perm@") ? PERM_STOP : [{ reply: "ok" }]) });
  s.project.write("wf.js", `${meta()}await agent("task", { label: "good" }); await agent("@perm@", { label: "bad" }); return "done";`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_ret1"]);
  assert.equal(r.code, 0, r.stderr);
  const good = agentOf(s, "wf_ret1", "good");
  const bad = agentOf(s, "wf_ret1", "bad");
  assert.ok(good && bad, "both calls are journaled with their agent");
  assert.deepEqual(ids(s.fake, "deleteAgent"), [good]);
  assert.ok(!ids(s.fake, "archiveAgent").includes(good), "a returned call is deleted, never archived");
  assert.ok(ids(s.fake, "archiveAgent").includes(bad), "a failed call keeps an archived record");
  assert.equal(s.fake.agents.has(good), false);
  assert.ok(s.fake.agents.get(bad)?.archivedAt);
});

test("retention: a done run archives its session agents (a later run may adopt them); a kept one stays live", async () => {
  const s = wfSetup({ responder: () => [{ reply: "ok" }] });
  s.project.write("wf.js", `${meta()}await agent("one", { label: "s1", session: "s" }); await agent("two", { label: "s2", session: "s" }); await agent("kept", { label: "k", session: "k", keep: true }); return "done";`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_ret2"]);
  assert.equal(r.code, 0, r.stderr);
  const sessionAgent = agentOf(s, "wf_ret2", "s1");
  assert.equal(agentOf(s, "wf_ret2", "s2"), sessionAgent, "the second call of the session reuses its agent");
  const kept = agentOf(s, "wf_ret2", "k");
  assert.deepEqual(ids(s.fake, "archiveAgent"), [sessionAgent]);
  assert.equal(s.fake.callsOf("deleteAgent").length, 0, "a session agent is never deleted at run end");
  assert.equal(s.fake.agents.get(kept)?.archivedAt, null, "a kept session agent is neither deleted nor archived");
});

test("retention: fanout --collect deletes a collected agent; --keep leaves it live", async () => {
  const s = phSetup();
  s.fake.setResponder((agent) => [{ reply: `ok ${agent.title}` }]);
  s.project.write("f.txt", "=== a\nA\n");
  const r = await s.ph(["fanout", "--file", "f.txt", "--collect", "out"]);
  assertExit(r, 0);
  assert.equal(s.project.read("out/a.md"), "ok a\n");
  assert.equal(s.fake.callsOf("deleteAgent").length, 1);
  assert.equal(s.fake.callsOf("archiveAgent").length, 0);

  s.project.write("g.txt", "=== b\nB\n");
  const kept = await s.ph(["fanout", "--file", "g.txt", "--collect", "out", "--keep"]);
  assertExit(kept, 0);
  assert.equal(s.fake.callsOf("deleteAgent").length, 1, "--keep deletes nothing");
  assert.equal(s.fake.callsOf("archiveAgent").length, 0, "--keep archives nothing");
});

test("retention: a workflow run deletes this project's kit agents archived longer than the retention, and nothing else", async () => {
  const s = wfSetup({ responder: () => [{ reply: "ok" }] });
  const root = s.project.root;
  const old = s.fake.addAgent({ title: "old-kit", labels: { "harness.name": "old-kit", "harness.root": root }, archivedAt: OLD, status: "closed" });
  // An agent from before the harness.root label: its cwd (a worktree under the root) makes it this project's.
  const legacy = s.fake.addAgent({ title: "legacy-kit", cwd: path.join(root, ".claude", "worktrees", "w1"), labels: { "harness.name": "legacy-kit" }, archivedAt: OLD, status: "closed" });
  s.fake.addAgent({ title: "recent-kit", labels: { "harness.name": "recent-kit", "harness.root": root }, archivedAt: RECENT, status: "closed" });
  s.fake.addAgent({ title: "owner-agent", cwd: root, archivedAt: OLD, status: "closed" });
  s.fake.addAgent({ title: "live-kit", labels: { "harness.name": "live-kit", "harness.root": root } });
  // Audit H-3: one daemon serves every project; another project's archived kit agents keep that project's retention.
  s.fake.addAgent({ title: "other-project", labels: { "harness.name": "other", "harness.root": path.join(path.dirname(root), "other-project") }, archivedAt: OLD, status: "closed" });
  s.fake.addAgent({ title: "other-legacy", cwd: path.join(path.dirname(root), "other-project"), labels: { "harness.name": "other-legacy" }, archivedAt: OLD, status: "closed" });
  s.project.write("wf.js", `${meta()}return "nothing to call";`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_ret4"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(ids(s.fake, "deleteAgent").sort(), [old.id, legacy.id].sort());
  assert.ok(r.out.includes("log pruned 2 archived kit agent(s) older than 3 day(s)"), r.out.join("\n"));
});

test("retention: an agent ph starts carries the project root label the prune scopes by", async () => {
  const s = wfSetup({ responder: () => [{ reply: "ok" }] });
  s.project.write("wf.js", `${meta()}await agent("one", { label: "s1", session: "s" }); return "done";`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_ret8"]);
  assert.equal(r.code, 0, r.stderr);
  const created = s.fake.callsOf("createAgent")[0].args[0];
  assert.equal(created.labels["harness.root"], s.project.root);
});

test("retention: archived_agent_retention_days 0 prunes nothing", async () => {
  const s = wfSetup({ overlay: { archived_agent_retention_days: 0 }, responder: () => [{ reply: "ok" }] });
  s.fake.addAgent({ title: "old-kit", labels: { "harness.name": "old-kit" }, archivedAt: OLD, status: "closed" });
  s.project.write("wf.js", `${meta()}return "nothing to call";`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_ret5"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(s.fake.callsOf("fetchAgentHistory").length, 0);
  assert.equal(s.fake.callsOf("deleteAgent").length, 0);
});

test("retention: ph archive archives the named agent and prunes old archived kit agents", async () => {
  const s = phSetup();
  const worker = addSub(s.fake, { title: "worker", labels: { "harness.name": "worker" } });
  const old = s.fake.addAgent({ title: "old", labels: { "harness.name": "old", "harness.root": s.project.root }, archivedAt: OLD, status: "closed" });
  const r = await s.ph(["archive", "worker"]);
  assertExit(r, 0);
  assert.deepEqual(ids(s.fake, "archiveAgent"), [worker.id]);
  assert.deepEqual(ids(s.fake, "deleteAgent"), [old.id]);
});

test("retention: a failed prune is a warning and the run goes on", async () => {
  const s = wfSetup({ responder: () => [{ reply: "ok" }] });
  s.fake.client.fetchAgentHistory = async () => {
    throw new Error("history down");
  };
  s.project.write("wf.js", `${meta()}await agent("task", { label: "good" }); return "done";`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_ret7"]);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.out.includes("log warning: archived agents not pruned: history down"), r.out.join("\n"));
  assert.deepEqual(ids(s.fake, "deleteAgent"), [agentOf(s, "wf_ret7", "good")]);
});
