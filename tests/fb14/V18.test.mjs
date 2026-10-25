// Kit feedback W18: red-check runs the phase's new tests against the execute baseline and records a receipt.
// A test that fails or fails to load on the old code is red. A test that passes is green, and a gap when a plan is tdd.
// No execute baseline is said by the verb; verify does not invent a human item for it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { makeTempProject, SHIP_DIR } from "../helpers/temp.mjs";
import { runScript } from "../gsd-flows/host.mjs";
import { makeWorld, PHASE_DIR } from "../gsd-flows/world.mjs";

const { runGsd } = await import(pathToFileURL(path.join(SHIP_DIR, ".agents/harness/gsd/commands.mjs")).href);
const { reconcileReport } = await import(pathToFileURL(path.join(SHIP_DIR, ".agents/harness/gsd/red-check.mjs")).href);
const { fingerprint, verificationStatusVerb } = await import(pathToFileURL(path.join(SHIP_DIR, ".agents/harness/gsd/status.mjs")).href);
const { requirePhase } = await import(pathToFileURL(path.join(SHIP_DIR, ".agents/harness/gsd/planning.mjs")).href);
const { reconcilePhase } = await import(pathToFileURL(path.join(SHIP_DIR, ".agents/harness/gsd/red-check.mjs")).href);

const NODE = process.execPath;
const PD = ".planning/phases/01-core";
const CHECK = `import fs from "node:fs";
const file = process.argv[2];
const testText = fs.readFileSync(file, "utf8");
const src = fs.readFileSync("src/a.js", "utf8");
if (testText.includes("LOAD")) {
  console.error("Error: Cannot find module 'missing'");
  process.exit(1);
}
if (testText.includes("WANT_NEW") && src.includes("OLD")) {
  console.error("assertion failed: expected NEW, got OLD");
  process.exit(1);
}
console.log("passed " + file);
process.exit(0);
`;

const commands = () => ({ build: [NODE, "-e", "process.exit(0)"], test: [NODE, "tools/check.mjs"], build_timeout_s: 30, test_timeout_s: 30, test_file_timeout_s: 30, gates: [], verify: {} });

function plan(id, { tdd = false, task = false, owns = "Path:test/" } = {}) {
  const type = tdd ? "type: tdd\n" : "";
  const attr = task ? ' tdd="true"' : "";
  return `---\nphase: 1\nplan: ${id}\nwave: 1\n${type}owns: ["${owns}"]\nfiles_modified: ["test/a.test.js", "src/a.js"]\n---\n<task${attr}><name>t</name><automated>cmd: node -v</automated></task>\n`;
}

const context = (decision) => `<decisions>\n- **D-01:** ${decision}\n</decisions>\n`;

async function gsd(root, args) {
  let out = "";
  const code = await runGsd(args, { root, out: (l) => { out += `${l}\n`; }, write: () => {}, err: () => {} });
  const line = out.trim().split(/\r?\n/).at(-1);
  return { code, json: JSON.parse(line), text: out };
}

function project({ tdd = true, task = false, decision = "keep it small", testText = "WANT_NEW\n", withBaseline = true } = {}) {
  const p = makeTempProject({
    files: {
      "src/a.js": "OLD\n",
      "tools/check.mjs": CHECK,
      [`${PD}/01-CONTEXT.md`]: context(decision),
      [`${PD}/01-01-PLAN.md`]: plan("01-01", { tdd, task }),
    },
    overlay: { adapter: { commands: commands() } },
  });
  const base = p.git("rev-parse", "HEAD");
  if (withBaseline) p.writeJson(`${PD}/execute-baseline.json`, { head: base });
  p.write("test/a.test.js", testText);
  p.write("src/a.js", "NEW\n");
  p.git("add", "-A");
  p.git("commit", "-q", "-m", "phase");
  return p;
}

function worktrees(p) {
  return p.git("worktree", "list").split(/\r?\n/).filter(Boolean);
}

test("V18 a new test that fails on the execute baseline is a red receipt, and the scratch worktree is gone", async () => {
  const p = project({ testText: "WANT_NEW\n" });
  const before = worktrees(p).length;
  const r = await gsd(p.root, ["red-check", PD]);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.json.status, "recorded");
  assert.equal(r.json.files.length, 1);
  assert.equal(r.json.files[0].file, "test/a.test.js");
  assert.equal(r.json.files[0].outcome, "red");
  assert.equal(r.json.files[0].failedToLoad, false);
  assert.deepEqual(r.json.gaps, []);
  const receipt = p.readJson(r.json.receipt);
  assert.equal(receipt.files[0].outcome, "red");
  assert.equal(receipt.baseline, r.json.baseline);
  assert.equal(worktrees(p).length, before, p.git("worktree", "list"));
  assert.equal(fs.existsSync(path.join(p.root, r.json.receipt)), true);
});

test("V18 a test that fails to load on the old code is red, not a human item", async () => {
  const p = project({ testText: "LOAD\n" });
  const r = await gsd(p.root, ["red-check", PD]);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.json.files[0].outcome, "red");
  assert.equal(r.json.files[0].failedToLoad, true);
  assert.deepEqual(r.json.gaps, []);
  assert.doesNotMatch(JSON.stringify(r.json), /human/i);
});

test("V18 a test that passes on the old code is a green receipt and a gap for a tdd plan", async () => {
  const p = project({ testText: "KEEP\n", tdd: true });
  const r = await gsd(p.root, ["red-check", PD]);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.json.files[0].outcome, "green");
  assert.equal(r.json.gaps.length, 1);
  assert.equal(r.json.gaps[0].plan, "01-01");
  assert.equal(r.json.gaps[0].file, "test/a.test.js");
  assert.match(r.json.gaps[0].reason, /passed on the execute baseline/);
  assert.equal(worktrees(p).length, 1);
});

test("V18 a task tdd=true is the same tdd plan, and a decision without tdd records green but not a gap", async () => {
  const taskPlan = project({ testText: "KEEP\n", tdd: false, task: true });
  const taskRun = await gsd(taskPlan.root, ["red-check", PD]);
  assert.equal(taskRun.json.gaps[0].plan, "01-01");
  const decided = project({ testText: "KEEP\n", tdd: false, decision: "Every fix gets a test that fails on the old code and passes with the fix." });
  const d = await gsd(decided.root, ["red-check", PD]);
  assert.equal(d.json.status, "recorded");
  assert.equal(d.json.files[0].outcome, "green");
  assert.deepEqual(d.json.gaps, []);
  const plain = project({ testText: "WANT_NEW\n", tdd: false, decision: "keep it small" });
  const skipped = await gsd(plain.root, ["red-check", PD]);
  assert.equal(skipped.json.status, "skipped");
  assert.equal(skipped.json.receipt, undefined);
  assert.equal(fs.existsSync(path.join(plain.root, PD, "evidence", "red-check.json")), false);
});

test("V18 no execute baseline: the verb says so and invents no human item", async () => {
  const p = project({ withBaseline: false, tdd: true });
  const r = await gsd(p.root, ["red-check", PD]);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.json.status, "no-baseline");
  assert.match(r.json.reason, /execute baseline/);
  assert.equal(r.json.gaps, undefined);
  assert.doesNotMatch(JSON.stringify(r.json), /human|UAT|supply/i);
  assert.equal(worktrees(p).length, 1);
  const receipt = p.readJson(r.json.receipt);
  assert.equal(receipt.status, "no-baseline");
});

test("V18 reconcile stamps a tdd green as gaps_found and drops an old-product human item", () => {
  const passed = `---\nstatus: passed\ncovered_files: ["a"]\ncovered_digest: "kit:abc"\nhuman_verification: [{"test":"Supply old-product assertion-failure evidence","expected":"RED"},{"test":"open the app","expected":"it starts","why_human":"visual"}]\n---\nreport\n`;
  const stamped = reconcileReport(passed, { status: "recorded", gaps: [{ plan: "01-01", file: "test/a.test.js", reason: "passed on the execute baseline" }] });
  assert.equal(stamped.changed, true);
  assert.match(stamped.text, /^status: "gaps_found"$/m);
  assert.match(stamped.text, /test\/a\.test\.js/);
  assert.doesNotMatch(stamped.text, /old-product/);
  assert.match(stamped.text, /open the app/);
  const only = reconcileReport(passed, { status: "no-baseline", gaps: [] });
  assert.match(only.text, /^status: "human_needed"$/m);
  assert.doesNotMatch(only.text, /old-product/);
  assert.match(only.text, /open the app/);
  const cleared = `---\nstatus: human_needed\ncovered_files: ["a"]\ncovered_digest: "kit:abc"\nhuman_verification: [{"test":"supply old-product assertion-failure evidence","expected":"fails on the old code"}]\n---\nbody\n`;
  const gone = reconcileReport(cleared, { status: "no-baseline", gaps: [] });
  assert.match(gone.text, /^status: "passed"$/m);
  assert.doesNotMatch(gone.text, /old-product/);
});

const REPORT = `${PHASE_DIR}/01-VERIFICATION.md`;

function verifyWorld() {
  const w = makeWorld({ files: { [`${PHASE_DIR}/01-01-PLAN.md`]: plan("01-01") } });
  const phase = () => requirePhase(w.root, PHASE_DIR);
  const real = (fn) => (args, input) => {
    try { return fn(args, input); } catch (e) { return { code: e.exitCode ?? 1, json: { ...(e.extra ?? {}), error: e.message } }; }
  };
  w.gsd.on("verification status", real(() => verificationStatusVerb(w.root, phase())));
  w.gsd.on("verification fingerprint", real((args) => ({ code: 0, json: fingerprint(w.root, phase(), args.slice(1)) })));
  w.gsd.on("phase complete", () => { w.events.push("phase complete"); return { completed: true }; });
  w.gsd.on("requirements revert", () => { w.events.push("requirements revert"); return { reverted: ["R-1"] }; });
  return w;
}

function writeReport(w, prompt, fm) {
  const files = JSON.parse(/covered_files: (\[.*?\]), covered_digest/.exec(prompt)[1]);
  const digest = /covered_digest: (\S+)/.exec(prompt)[1];
  const body = { status: fm.status, covered_files: files, covered_digest: digest, ...fm };
  const lines = Object.entries(body).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  w.write(REPORT, `---\n${lines.join("\n")}\n---\nreport\n`);
}

test("V18 verify passes the receipt to the verifier; a tdd green becomes plan-gaps even when the verifier says passed", async () => {
  const w = verifyWorld();
  const receipt = `${PHASE_DIR}/evidence/red-check.json`;
  w.write(receipt, `${JSON.stringify({ status: "recorded", gaps: [{ plan: "01-01", file: "test/a.test.js", reason: "passed on the execute baseline" }], files: [{ file: "test/a.test.js", outcome: "green" }] }, null, 2)}\n`);
  w.gsd.on("red-check", (args) => {
    if (args.includes("--reconcile")) return reconcilePhase(w.root, requirePhase(w.root, PHASE_DIR));
    return { status: "recorded", receipt, baseline: "aaa", head: "bbb", gaps: [{ plan: "01-01", file: "test/a.test.js", reason: "passed on the execute baseline" }], files: [{ file: "test/a.test.js", outcome: "green" }] };
  });
  const r = await runScript("gsd-verify", {
    root: w.root, gsd: w.gsd, args: { phaseDir: PHASE_DIR },
    agent: (prompt) => { writeReport(w, prompt, { status: "passed", gaps: [], human_verification: [] }); return { status: "passed" }; },
  });
  assert.match(r.calls[0].prompt, new RegExp(receipt.replace(/[.]/g, "\\.")));
  assert.match(r.calls[0].prompt, /gaps_found/);
  assert.match(r.calls[0].prompt, /Do not ask a human to supply old-product/);
  assert.equal(r.result.status, "gaps_found", JSON.stringify(r.result));
  assert.equal(r.result.route, "plan-gaps");
  assert.equal(r.result.redCheck, "recorded");
  assert.ok(w.events.includes("requirements revert"));
  assert.equal(w.events.includes("phase complete"), false);
});

test("V18 verify with no baseline does not put an old-product ask on the UAT", async () => {
  const w = verifyWorld();
  const receipt = `${PHASE_DIR}/evidence/red-check.json`;
  w.write(receipt, `${JSON.stringify({ status: "no-baseline", reason: "no execute baseline", gaps: [] }, null, 2)}\n`);
  w.gsd.on("red-check", (args) => {
    if (args.includes("--reconcile")) return reconcilePhase(w.root, requirePhase(w.root, PHASE_DIR));
    return { status: "no-baseline", receipt, reason: "no execute baseline: phase has no execute-baseline.json" };
  });
  const r = await runScript("gsd-verify", {
    root: w.root, gsd: w.gsd, args: { phaseDir: PHASE_DIR },
    agent: (prompt) => {
      writeReport(w, prompt, {
        status: "human_needed",
        human_verification: [
          { test: "Supply old-product assertion-failure evidence", expected: "fails on the old code" },
          { test: "open the app", expected: "it starts", why_human: "visual" },
        ],
      });
      return { status: "human_needed" };
    },
  });
  assert.match(r.calls[0].prompt, /no execute baseline/);
  assert.match(r.calls[0].prompt, /Do not ask a human to supply old-product/);
  assert.equal(r.result.status, "human_needed", JSON.stringify(r.result));
  assert.equal(r.result.route, "uat");
  const uat = w.read(`${PHASE_DIR}/01-UAT.md`);
  assert.match(uat, /open the app/);
  assert.doesNotMatch(uat, /old-product|fails on the old/);
  assert.equal(w.events.includes("phase complete"), false);
});
