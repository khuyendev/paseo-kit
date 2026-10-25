// ph gsd red-check (kit feedback W18). Upstream TDD records RED by running the new test before the
// implementation and committing `test({phase}-{plan}): ...` (`gsd-core/references/tdd.md`). The kit executor
// never commits, so that commit does not exist and gate evidence is only the green run. This verb is that
// receipt: the test files the phase added or changed, run against the execute baseline in a scratch worktree.
// verify-work does not ask a human for this; a green result on a tdd plan is upstream's unexpected green.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileTestArgvs, matchesGlob, ownsGlob, testCommandOf } from "../adapter/contract.mjs";
import { withMutex } from "../adapter/mutex.mjs";
import { readJsonIf, writeJsonAtomic, writeTextAtomic } from "../lib/io.mjs";
import { toSlash } from "../lib/paths.mjs";
import { applyWorktreeSetup, removeSetupLinks, setupEntries } from "../runtime/worktree-setup.mjs";
import { asArray, done, fail, idList, readIf, rel } from "./common.mjs";
import { decisionsOf } from "../lib/owner-answers.mjs";
import { git, headOf } from "./git.mjs";
import { parseDecisions } from "./plan-checks.mjs";
import { normPlanId, phaseFile, readPlans, requirePhase } from "./planning.mjs";
import { fileTimeoutS, runBoundedTests, testLockName } from "./test-run.mjs";
import { frontmatter } from "./yaml.mjs";

const FAIL_ON_OLD = /\b(?:fails?|failing|failed)\s+on\s+(?:the\s+)?old\b|\bold[-\s]product\b|\bold[-\s]production\b|\bfail-on-old\b/i;
const OLD_PRODUCT_ASK = /old[-\s]?product|old[-\s]?production|fail-on-old|fails? on the old|assertion-failure evidence/i;
const LOAD_RE = /cannot find module|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|SyntaxError|failed to load|build failed|compilation (?:failed|error)|error C\d{4}|error LNK|Cannot find name|undefined reference/i;
const GAP_REASON = "passed on the execute baseline; a tdd plan's test must fail on the old code";

const receiptPath = (phase) => path.join(phase.dir, "evidence", "red-check.json");

function planIsTdd(plan) {
  if (String(plan.fm?.type ?? "").trim().toLowerCase() === "tdd") return true;
  return (plan.tasks ?? []).some((t) => /\btdd\s*=\s*"true"/i.test(t.attrs ?? ""));
}

function manifestOf(phase) {
  try {
    return readJsonIf(path.join(phase.dir, `${phase.padded}-PLAN-OUTLINE.manifest.json`), null);
  } catch {
    return null;
  }
}

function ownsFile(cfg, plan, file, manifest) {
  const extra = (manifest?.plans ?? []).filter((p) => String(p?.id) === plan.id).flatMap((p) => p.owns ?? []);
  for (const entry of [...(plan.owns ?? []), ...extra.map(String)]) {
    const glob = ownsGlob(cfg, entry);
    if (glob && (file === glob || matchesGlob(file, glob))) return true;
    const raw = String(entry).replace(/\\/g, "/").replace(/^\.\//, "");
    if (file === raw || (raw.endsWith("/") && file.startsWith(raw))) return true;
  }
  return (plan.filesModified ?? []).includes(file);
}

// A green file is a gap for the tdd plan that owns it. Unowned, it is a gap for every tdd plan of the
// scope: the phase added a test that does not fail on the old code. A file another plan owns is not.
function gapPlans(cfg, plans, file, manifest) {
  const tdd = plans.filter(planIsTdd);
  if (!tdd.length) return [];
  const owners = plans.filter((p) => ownsFile(cfg, p, file, manifest));
  if (owners.length) return owners.filter(planIsTdd);
  const named = tdd.filter((p) => (p.filesModified ?? []).includes(file));
  return named.length ? named : tdd;
}

function wantsRed(plans, phase) {
  if (plans.some(planIsTdd)) return true;
  const texts = [];
  for (const d of parseDecisions(readIf(phaseFile(phase, "CONTEXT.md")) ?? "").decisions) texts.push(`${d.id} ${d.text}`);
  for (const d of decisionsOf(phase.dir)) texts.push(`${d.decision} ${d.text ?? ""}`);
  for (const p of plans) texts.push(p.body ?? "");
  return texts.some((t) => FAIL_ON_OLD.test(t));
}

function selectPlans(phase, plans, spec) {
  if (spec === undefined) return plans;
  const want = new Set(idList(spec).map((id) => (/^\d+$/.test(id) ? `${phase.padded}-${id.padStart(2, "0")}` : normPlanId(id))));
  if (!want.size) throw fail("red-check --plans needs plan ids");
  const known = new Set(plans.map((p) => p.id));
  const missing = [...want].filter((id) => !known.has(id));
  if (missing.length) throw fail(`red-check --plans: ${missing.join(", ")} is not a plan of phase ${phase.padded}`);
  return plans.filter((p) => want.has(p.id));
}

function changedTests(root, baseline, isTest) {
  const diff = git(root, ["diff", "--name-status", "--no-renames", "-z", baseline, "HEAD"]);
  if (diff.code !== 0) return { error: (diff.stderr || diff.error?.message || "git diff failed").split("\n")[0] };
  const parts = diff.stdout.split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const status = parts[i][0];
    const file = toSlash(parts[i + 1]);
    if (status !== "A" && status !== "M" && status !== "T") continue;
    if (file.startsWith(".planning/") || file.startsWith("_workspace/")) continue;
    if (isTest(file)) files.push(file);
  }
  return { files };
}

function failureSummary(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bad = lines.filter((l) => /\b(error|fail|hung|timeout|exception|assert|cannot find)/i.test(l));
  return (bad.length ? bad : lines.slice(-8)).slice(0, 12).map((l) => l.slice(0, 180)).join("\n");
}

function removeScratch(root, dir) {
  try { removeSetupLinks(dir, git); } catch { /* no setup record */ }
  git(root, ["worktree", "remove", "--force", dir]);
  fs.rmSync(dir, { recursive: true, force: true });
  git(root, ["worktree", "prune"]);
}

function behaviorCount(fm) {
  const v = fm.behavior_unverified;
  if (Array.isArray(v)) return v.length;
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function oldProductAsk(item) {
  const text = typeof item === "string" ? item : `${item?.test ?? ""} ${item?.expected ?? ""} ${item?.name ?? ""} ${item?.why_human ?? ""} ${item?.description ?? ""}`;
  return OLD_PRODUCT_ASK.test(text);
}

function mergeGaps(existing, added) {
  const out = [...existing];
  for (const gap of added) {
    const plan = gap?.plan ?? null;
    const file = gap?.file ?? null;
    if (!file || out.some((g) => g?.file === file && (g?.plan ?? null) === plan)) continue;
    out.push({ plan, file, reason: gap.reason || GAP_REASON });
  }
  return out;
}

function emitMap(fm) {
  return Object.entries(fm).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n");
}

// The report the verifier wrote, corrected from the receipt. Tdd greens are gaps. An ask to supply
// old-product evidence is dropped: the receipt is that evidence, or the statement that there is no baseline.
export function reconcileReport(text, receipt) {
  if (!receipt || (receipt.status !== "recorded" && receipt.status !== "no-baseline" && receipt.status !== "unavailable")) return { text, changed: false };
  const parsed = frontmatter(text);
  if (!parsed.present || parsed.error) return { text, changed: false };
  const fm = { ...parsed.fm };
  const hadGaps = Object.hasOwn(fm, "gaps");
  const hadHuman = Object.hasOwn(fm, "human_verification");
  const previousHuman = asArray(fm.human_verification);
  const human = previousHuman.filter((item) => !oldProductAsk(item));
  const dropped = human.length < previousHuman.length;
  const mergedGaps = mergeGaps(asArray(fm.gaps), asArray(receipt.gaps));
  let status = fm.status;
  if (mergedGaps.length) status = "gaps_found";
  else if (dropped) status = human.length || behaviorCount(fm) > 0 ? "human_needed" : "passed";
  const same = status === fm.status && JSON.stringify(mergedGaps) === JSON.stringify(asArray(fm.gaps)) && JSON.stringify(human) === JSON.stringify(previousHuman);
  if (same) return { text, changed: false };
  fm.status = status;
  if (mergedGaps.length || hadGaps) fm.gaps = mergedGaps;
  else delete fm.gaps;
  if (human.length || hadHuman) fm.human_verification = human;
  else delete fm.human_verification;
  const next = `---\n${emitMap(fm)}\n---\n${parsed.body}`;
  return { text: next, changed: next !== text };
}

export function reconcilePhase(root, phase) {
  const file = receiptPath(phase);
  const receipt = readJsonIf(file, null);
  const report = phaseFile(phase, "VERIFICATION.md");
  const text = readIf(report);
  if (!receipt || text === null) return { changed: false, status: receipt?.status ?? "missing" };
  const next = reconcileReport(text, receipt);
  if (next.changed) writeTextAtomic(report, next.text);
  return { changed: next.changed, status: receipt.status, reportStatus: frontmatter(next.text).fm?.status ?? null };
}

function writeReceipt(root, phase, body) {
  const file = receiptPath(phase);
  writeJsonAtomic(file, body);
  return done({ ...body, receipt: rel(root, file) });
}

function skip(phase, reason) {
  fs.rmSync(receiptPath(phase), { force: true });
  return done({ status: "skipped", reason });
}

async function runFiles(g, phase, { baseline, head, files, plans, manifest }) {
  const { cfg, codeRoot: root } = g;
  const { argv: command } = testCommandOf(cfg);
  if (!command?.length) return writeReceipt(root, phase, { status: "unavailable", reason: "tests not configured (adapter.commands.test)", baseline, head, files: [], gaps: [] });
  const timeoutS = fileTimeoutS(cfg.adapter.commands);
  const scratch = path.join(os.tmpdir(), `paseo-red-${process.pid}-${Date.now()}`);
  const added = git(root, ["worktree", "add", "--detach", scratch, baseline]);
  if (added.code !== 0) {
    fs.rmSync(scratch, { recursive: true, force: true });
    return writeReceipt(root, phase, { status: "unavailable", reason: `could not check out the execute baseline: ${(added.stderr || added.error?.message || "git worktree add failed").split("\n")[0]}`, baseline, head, files: [], gaps: [] });
  }
  const rows = [];
  let crashed = null;
  try {
    const setup = cfg.adapter.worktree_setup;
    if (setupEntries(setup).length) await applyWorktreeSetup(root, { top: root, path: scratch }, setup, git);
    const todo = [];
    for (const file of files) {
      const src = path.join(root, file);
      if (!fs.existsSync(src)) {
        rows.push({ file, outcome: "red", exitCode: null, failedToLoad: true, plans: [], summary: "test file missing at HEAD", command: null });
        continue;
      }
      const dest = path.join(scratch, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
      todo.push(file);
    }
    const lock = testLockName(root, cfg);
    await withMutex(lock, async () => {
      for (const file of todo) {
        const argv = testCommandOf(cfg, fileTestArgvs(cfg.adapter.commands, [file], command)[0]).argv;
        const r = await runBoundedTests({ cwd: scratch, argv, files: [], timeoutS, fileTimeoutS: timeoutS });
        const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}${r.error ? `\n${r.error}` : ""}`;
        const failedToLoad = Boolean((r.error && r.code === null) || (!r.timedOut && r.code !== 0 && LOAD_RE.test(text)));
        rows.push({
          file,
          outcome: !r.timedOut && r.code === 0 ? "green" : "red",
          exitCode: r.timedOut ? 124 : r.code,
          failedToLoad,
          plans: plans.filter((p) => ownsFile(cfg, p, file, manifest)).map((p) => p.id),
          summary: failureSummary(text),
          command: argv,
        });
      }
    });
  } catch (e) {
    crashed = e;
  } finally {
    removeScratch(root, scratch);
  }
  if (crashed) return writeReceipt(root, phase, { status: "unavailable", reason: crashed.message, baseline, head, files: [], gaps: [] });
  rows.sort((a, b) => a.file.localeCompare(b.file));
  const gaps = [];
  for (const row of rows) {
    if (row.outcome !== "green") continue;
    for (const plan of gapPlans(cfg, plans, row.file, manifest)) gaps.push({ plan: plan.id, file: row.file, reason: GAP_REASON });
  }
  return writeReceipt(root, phase, {
    status: "recorded",
    reason: rows.length ? null : "no test file added or changed since the execute baseline",
    baseline,
    head,
    files: rows,
    gaps,
  });
}

export async function redCheck(g, ref, opts = {}) {
  if (!ref) throw fail("red-check needs a phase: ph gsd red-check <phase> [--plans <ids>]");
  const phase = requirePhase(g.codeRoot, ref);
  if (opts.reconcile === true) return done(reconcilePhase(g.codeRoot, phase));
  const plans = selectPlans(phase, readPlans(phase), opts.plans);
  if (!wantsRed(plans, phase)) return skip(phase, "no tdd plan and no fail-on-old decision");
  const baselineFile = path.join(phase.dir, "execute-baseline.json");
  let baseline = null;
  try { baseline = readJsonIf(baselineFile, null); } catch { baseline = null; }
  const head = typeof baseline?.head === "string" ? baseline.head.trim() : "";
  if (!head) {
    return writeReceipt(g.codeRoot, phase, { status: "no-baseline", reason: `no execute baseline: ${rel(g.codeRoot, baselineFile)} is missing or has no head`, baseline: null, head: headOf(g.codeRoot) });
  }
  const kind = git(g.codeRoot, ["cat-file", "-t", head]);
  if (kind.code !== 0 || kind.stdout.trim() !== "commit") {
    return writeReceipt(g.codeRoot, phase, { status: "no-baseline", reason: `execute baseline ${head.slice(0, 12)} is not a commit`, baseline: head, head: headOf(g.codeRoot) });
  }
  const { isTestFile } = await import("../../workflows/lib/flow-checks.mjs");
  const isTest = (file) => isTestFile(file, g.cfg.adapter.checks ?? {});
  const changed = changedTests(g.codeRoot, head, isTest);
  if (changed.error) return writeReceipt(g.codeRoot, phase, { status: "unavailable", reason: changed.error, baseline: head, head: headOf(g.codeRoot), files: [], gaps: [] });
  const manifest = manifestOf(phase);
  if (!changed.files.length) {
    return writeReceipt(g.codeRoot, phase, { status: "recorded", reason: "no test file added or changed since the execute baseline", baseline: head, head: headOf(g.codeRoot), files: [], gaps: [] });
  }
  return runFiles(g, phase, { baseline: head, head: headOf(g.codeRoot), files: changed.files, plans, manifest });
}
