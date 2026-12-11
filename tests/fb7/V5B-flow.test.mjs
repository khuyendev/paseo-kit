// Kit feedback #99 F1, F2 (V5B) in gsd-plan: a planner's owner marker is answered with `ph gsd decide` and a rerun that revises the
// plans for the decision (upstream plan-phase: one planner revises); research scope questions stop at Discuss before the planner
// writes; plans already recorded are not stopped by them.
import assert from "node:assert/strict";
import test from "node:test";
import { gsd as realGsd } from "../gsd-core/fixture.mjs";
import { runScript } from "../gsd-flows/host.mjs";
import { makeWorld, PHASE_DIR, plannerResponder } from "../gsd-flows/world.mjs";

const plan = (w, overrides = {}, args = {}) => runScript("gsd-plan", { root: w.root, args: { phaseDir: PHASE_DIR, ...args }, gsd: w.gsd, agent: plannerResponder(w, { overrides }) });
const labels = (r) => r.calls.map((c) => c.opts.label);
// The real verbs in the fake world: the revision keys (so decisions count as the kit counts them) and the research questions.
function realVerbs(w, keys) {
  for (const key of keys) w.gsd.on(key, async (_a, input, argv) => { const r = await realGsd(w.root, argv, { stdin: input }); return { code: r.code, json: r.json }; });
}
const decide = async (w, ...argv) => {
  const r = await realGsd(w.root, ["decide", "1", ...argv]);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  return r.json;
};
const SPLIT = "---\nstatus: complete\n---\n# Research\n\n## Open Questions\n\n- **Directory/timeline requirement split:** directory cache here, timeline paint deferred.\n- **Comparator:** plan a fixture-backed task.\n";

test("V5B a planner's REVISION_CONFLICT is answered with ph gsd decide and existing revise, not a CONTEXT edit", async () => {
  const r = await plan(makeWorld(), { planner: () => ({ marker: "REVISION_CONFLICT", summary: "the verify runs a test no plan owns" }) });
  assert.equal(r.result.status, "needs-owner", JSON.stringify(r.result));
  assert.equal(r.result.stage, "Plan");
  assert.equal(r.result.answer.verb, "decide");
  assert.match(r.result.answer.command, /ph\.mjs gsd decide 01 --text "<the decision>", set \{"existing":"revise"\} in the args file/);
  assert.doesNotMatch(r.result.answer.command, /CONTEXT|--outline|--plans/);
});

test("V5B a decision is a planning input: the next run asks about the plans, and existing revise sends the decision to the planner", async () => {
  const w = makeWorld();
  realVerbs(w, ["revisions hash", "revisions check", "revisions record"]);
  const first = await plan(w);
  assert.equal(first.result.status, "planned", JSON.stringify(first.result));
  assert.deepEqual(labels(await plan(w)), [], "recorded plans and a passed check are kept");
  await decide(w, "--plans", "01-02", "--text", "01-02 owns route_restore_test and its fixtures");
  const asked = await plan(w);
  assert.deepEqual([asked.result.status, asked.result.stage, asked.result.answer.args], ["needs-owner", "Plan", { existing: "revise" }]);
  const revised = await plan(w, {}, { existing: "revise" });
  assert.equal(revised.result.status, "planned", JSON.stringify(revised.result));
  assert.deepEqual(labels(revised), ["planner", "checker-1"]);
  assert.match(revised.calls[0].prompt, /Owner decisions after discuss .*\n- D-02 \(plans 01-02\): 01-02 owns route_restore_test and its fixtures\n/);
  assert.match(revised.calls[0].prompt, /already has these plans/);
});

test("V5B research scope questions stop at Discuss before the planner writes; a decide --question lets the next run plan", async () => {
  const w = makeWorld({ files: { [`${PHASE_DIR}/01-RESEARCH.md`]: SPLIT } });
  realVerbs(w, ["research questions"]);
  const r = await plan(w);
  assert.equal(r.result.status, "needs-owner", JSON.stringify(r.result));
  assert.equal(r.result.stage, "Discuss");
  assert.deepEqual(r.result.questions.map((q) => [q.n, q.title]), [[1, "Directory/timeline requirement split"]]);
  assert.equal(r.result.answer.verb, "decide");
  assert.match(r.result.answer.command, /gsd decide 01 --question <n> --text "<the decision>"/);
  assert.deepEqual(labels(r), [], "no planner ran");
  await decide(w, "--question", "1", "--text", "DIR-02 here is the directory cache only");
  const next = await plan(w);
  assert.equal(next.result.status, "planned", JSON.stringify(next.result));
  assert.match(next.calls.find((c) => c.opts.label === "planner").prompt, /- D-02: DIR-02 here is the directory cache only/);
});

test("V5B plans already recorded are not stopped by a scope question the research lists", async () => {
  const w = makeWorld({ files: { [`${PHASE_DIR}/01-RESEARCH.md`]: SPLIT } });
  const first = await plan(w);
  assert.equal(first.result.status, "planned", JSON.stringify(first.result));
  realVerbs(w, ["research questions"]);
  const again = await plan(w);
  assert.equal(again.result.status, "planned", JSON.stringify(again.result));
  assert.equal(w.gsd.callsOf("research questions").length, 1, "asked only by the first run, whose fake verb answered none");
});
