// G004 (kit-feedback 13, 20): the quick-plan check drives revision, the stall test and the cap from blockers only; warnings are
// carried into the run result. gsd-plan follows upstream plan-phase step 12 (BLOCKER + WARNING count; plan.test.mjs), and a probe
// that could not look stays a carried warning there.
import assert from "node:assert/strict";
import test from "node:test";
import { quickVerification } from "../../ship/.agents/workflows/lib/flow-project.mjs";
import { runScript } from "../gsd-flows/host.mjs";
import { makeWorld, PHASE_DIR, plannerResponder, planText } from "../gsd-flows/world.mjs";

const plan = (w, args = {}, overrides = {}) => runScript("gsd-plan", { root: w.root, args: { phaseDir: PHASE_DIR, ...args }, gsd: w.gsd, agent: plannerResponder(w, { overrides }) });
const labels = (r, prefix) => r.calls.filter((c) => c.opts.label.startsWith(prefix)).map((c) => c.opts.label);
const blocker = (description, plan = "01-01") => ({ plan, severity: "blocker", description });
const warning = (description, plan = "01-01") => ({ plan, severity: "warning", description });
// Checker answers round by round; the last round repeats.
function checkerRounds(...rounds) {
  let n = 0;
  return { "checker-": () => ({ issues: rounds[Math.min(n++, rounds.length - 1)] }) };
}

test("G004 a probe warning that could not look does not stop the phase", async () => {
  const w = makeWorld();
  w.probes.owns = { code: 69, json: { status: "unavailable", reason: "no adapter" } };
  const r = await plan(w, { maxCheckIterations: 1 });
  assert.equal(r.result.status, "planned");
  assert.ok(r.result.warnings.some((x) => x.includes("owns could not look")));
});

const Q = ".planning/quick/261020-001-fix";
const ID = "261020-001";
const CONTEXT = `${Q}/${ID}-CONTEXT.md`;
// quick-plan --full with a checker that answers round by round; the verifier writes a passed report.
function quickRun(checks) {
  const w = makeWorld({ passCommands: true, files: { ".planning/ROADMAP.md": "# Roadmap\n", [CONTEXT]: "<decisions>\n- **D-01:** keep it small\n</decisions>\n" } });
  let n = 0;
  const agent = (p, o) => {
    if (o.label === "quick-research") { w.write(`${Q}/${ID}-RESEARCH.md`, "research\n"); return "researched"; }
    if (o.label === "quick-plan") { w.write(`${Q}/${ID}-PLAN.md`, planText("01-01")); return { marker: "PLANNING COMPLETE" }; }
    if (o.label.startsWith("quick-check")) return { issues: checks[Math.min(n++, checks.length - 1)] };
    if (o.label.startsWith("quick-revise")) return { marker: "REVISION COMPLETE" };
    if (o.label === "quick-exec") { w.write(`${Q}/${ID}-SUMMARY.md`, "summary\n"); return { taskResults: [] }; }
    if (o.label === "quick-verify") {
      const fp = quickVerification(w.root, Q, "fingerprint");
      w.write(`${Q}/${ID}-VERIFICATION.md`, `---\nstatus: passed\ncovered_files: ${JSON.stringify(fp.covered_files)}\ncovered_digest: ${fp.covered_digest}\ngaps: []\nhuman_verification: []\n---\nreport\n`);
      return { status: "passed" };
    }
    return null;
  };
  return runScript("gsd-quick", { root: w.root, gsd: w.gsd, args: { full: true, dir: Q, description: "fix", contextPath: CONTEXT }, agent });
}

test("G004 quick: a warning-only check passes once, with no revision, and returns the warning", async () => {
  const r = await quickRun([[{ severity: "warning", description: "scope" }]]);
  assert.equal(r.result.status, "done");
  assert.deepEqual(labels(r, "quick-check"), ["quick-check-1"]);
  assert.deepEqual(labels(r, "quick-revise"), []);
  assert.deepEqual(r.result.warnings, ["checker: scope"]);
});

test("G004 quick: a revision carries the blocker only; the warning is not sent back to the planner", async () => {
  const r = await quickRun([[{ severity: "blocker", description: "revise me" }, { severity: "warning", description: "soft" }], [{ severity: "warning", description: "soft" }]]);
  assert.equal(r.result.status, "done");
  assert.deepEqual(labels(r, "quick-check"), ["quick-check-1", "quick-check-2"]);
  assert.deepEqual(r.result.warnings, ["checker: soft"]);
  const revise = r.calls.find((c) => c.opts.label === "quick-revise-1").prompt;
  assert.match(revise, /revise me/);
  assert.doesNotMatch(revise, /soft/);
});
