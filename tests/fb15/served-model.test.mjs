// Audit 2026-12-11: an alias (claude-opus[1m]) names no version; the served version comes from the agent's Claude Code
// transcript (assistant message.model), is journaled with each call and prices it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { projectSlug, servedModelsIn, servedModelsOf, transcriptPath } from "../../ship/.agents/harness/paseo-client/served.mjs";
import { runRecord } from "../../ship/.agents/harness/workflow/metrics.mjs";
import { makeTempDir } from "../helpers/temp.mjs";

const line = (type, model, timestamp) => JSON.stringify({ type, timestamp, message: { role: type, model } });

function transcript(configDir, cwd, sessionId, lines) {
  const dir = path.join(configDir, "projects", projectSlug(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sessionId}.jsonl`);
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}

test("served: counts the assistant model ids after sinceMs, skips synthetic and user lines and bad lines", () => {
  const home = makeTempDir("paseo kit served ");
  const file = transcript(home, "C:\\proj\\x", "abc-123", [
    line("user", "claude-opus[1m]", "2026-12-11T00:00:00.000Z"),
    line("assistant", "claude-sonnet-5-5", "2026-12-11T00:00:01.000Z"),
    "{not json",
    line("assistant", "<synthetic>", "2026-12-11T00:00:02.000Z"),
    line("assistant", "claude-opus-5-5", "2026-12-11T00:01:00.000Z"),
    line("assistant", "claude-opus-5-5", "2026-12-11T00:02:00.000Z"),
  ]);
  assert.deepEqual(servedModelsIn(file), { last: "claude-opus-5-5", counts: { "claude-sonnet-5-5": 1, "claude-opus-5-5": 2 } });
  assert.deepEqual(servedModelsIn(file, Date.parse("2026-12-11T00:00:30.000Z")), { last: "claude-opus-5-5", counts: { "claude-opus-5-5": 2 } });
  assert.equal(servedModelsIn(file, Date.parse("2026-12-12T00:00:00.000Z")), null);
  assert.equal(servedModelsIn(path.join(home, "missing.jsonl")), null);
});

test("served: the transcript is found by the cwd slug, else in any project folder; a bad session id finds nothing", () => {
  const home = makeTempDir("paseo kit served ");
  const file = transcript(home, "C:\\proj\\x", "s1", [line("assistant", "gpt-6.2-sol", "2026-12-11T00:00:00.000Z")]);
  assert.equal(projectSlug("C:\\Users\\fish\\Desktop\\paseo-kit"), "C--Users-fish-Desktop-paseo-kit");
  assert.equal(transcriptPath(home, "s1", "C:\\proj\\x"), file);
  assert.equal(transcriptPath(home, "s1", "D:\\elsewhere"), file);
  assert.equal(transcriptPath(home, "../s1", "C:\\proj\\x"), null);
  assert.equal(transcriptPath(home, "nope", null), null);
});

test("served: an agent snapshot resolves through its provider's CLAUDE_CONFIG_DIR in the Paseo config", () => {
  const home = makeTempDir("paseo kit served home ");
  const configDir = path.join(home, ".claude-circle");
  transcript(configDir, "C:\\proj\\y", "sess-9", [line("assistant", "gemini-4-neon", "2026-12-11T00:00:00.000Z")]);
  const paseoHome = path.join(home, ".paseo");
  fs.mkdirSync(paseoHome, { recursive: true });
  fs.writeFileSync(path.join(paseoHome, "config.json"), JSON.stringify({ agents: { providers: { "circle-agent": { extends: "claude", env: { CLAUDE_CONFIG_DIR: configDir } } } } }));
  const env = { HOME: home, USERPROFILE: home, PASEO_HOME: paseoHome };
  const agent = { provider: "circle-agent", cwd: "C:\\proj\\y", persistence: { sessionId: "sess-9" } };
  assert.deepEqual(servedModelsOf(agent, { env })?.last, "gemini-4-neon");
  assert.equal(servedModelsOf({ ...agent, persistence: null }, { env }), null);
});

test("served: the run ledger counts the served versions of each group", () => {
  const journal = [
    { status: "ok", label: "a", model: "circle/claude-opus[1m]", servedModel: "claude-opus-5-5", usage: { input: 1, output: 1, costUsd: 0.1 } },
    { status: "ok", label: "a", model: "circle/claude-opus[1m]", servedModel: "claude-opus-5-5", usage: { input: 1, output: 1, costUsd: 0.1 } },
    { status: "ok", label: "a", model: "circle/claude-opus[1m]", usage: { input: 1, output: 1, costUsd: 0.1 } },
  ];
  const rec = runRecord("wf_s", { name: "x", status: "done" }, journal, null);
  assert.deepEqual(rec.groups.map((g) => g.served), [{ "claude-opus-5-5": 2 }]);
});

test("served: a workflow call journals the served version and is priced as it", async () => {
  const { setup: wfSetup, meta } = await import("../workflow/helpers.mjs");
  const { readJournal } = await import("../../ship/.agents/harness/workflow/journal.mjs");
  const s = wfSetup({ responder: () => [{ reply: "ok" }] });
  const home = process.platform === "win32" ? s.env.USERPROFILE || s.env.HOME : s.env.HOME;
  const real = s.fake.client.fetchAgent.bind(s.fake.client);
  s.fake.client.fetchAgent = async (arg) => {
    const res = await real(arg);
    if (!res?.agent || res.agent.title === "caller") return res;
    const sessionId = `sess-${res.agent.id}`;
    transcript(path.join(home, ".claude"), res.agent.cwd, sessionId, [line("assistant", "claude-opus-5-5", "2030-01-01T00:00:00.000Z")]);
    return { agent: { ...res.agent, persistence: { sessionId } } };
  };
  s.project.write("wf.js", `${meta()}await agent("task", { label: "a" }); return "done";`);
  const r = await s.ph(["workflow", "--script", "wf.js", "--run-id", "wf_served"]);
  assert.equal(r.code, 0, r.stderr);
  const entry = readJournal(path.join(s.project.path("_workspace/_runs/wf_served"), "journal.jsonl")).find((e) => e.label === "a" && e.status === "ok");
  assert.equal(entry.servedModel, "claude-opus-5-5");
});
