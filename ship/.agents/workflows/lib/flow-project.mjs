// new-project, quick and forensics plumbing: roadmapper draft check (GSDF-95), research SUMMARY self-heal
// (GSDF-09), quick task directories (GSDF-61) and dated forensics report paths (GSDF-63).
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../../harness/config.mjs";
import { resolveInside } from "../../harness/lib/paths.mjs";
import { fingerprint, readVerification } from "../../harness/gsd/status.mjs";
import { classify, filesUnder, ownsPath } from "../../harness/gsd/adapter-hooks.mjs";
import { readPlan } from "../../harness/gsd/planning.mjs";
import { status } from "./flow-git.mjs";
import { owned, ownsPrefixes } from "./flow-owns.mjs";
import { readJsonIf, readText, writeTextAtomic } from "../../harness/lib/io.mjs";
import { validateDraft, v1RequirementIds } from "../../harness/gsd/draft.mjs";
export { v1RequirementIds };

export const DRAFT_ROADMAP = ".planning/drafts/ROADMAP.md";
export const DRAFT_TRACE = ".planning/drafts/traceability.json";
export const SUMMARY = ".planning/research/SUMMARY.md";
export const WRITE_CONTINUE = "<!-- gsd:write-continue -->";
const SUMMARY_MARKERS = ["## Executive Summary", "## Key Findings", "## Implications for Roadmap"];

const readIf = (abs) => (fs.existsSync(abs) ? readText(abs) : null);



export function draftCheck(root) {
  const cfg = loadConfig(root);
  const problems = [];
  const reqText = readIf(path.join(root, ".planning/REQUIREMENTS.md"));
  const draft = readIf(path.join(root, DRAFT_ROADMAP));
  const trace = readJsonIf(path.join(root, DRAFT_TRACE), null);
  if (reqText === null) problems.push(".planning/REQUIREMENTS.md missing");
  if (draft === null) problems.push(`${DRAFT_ROADMAP} missing`);
  if (!trace || typeof trace !== "object" || Array.isArray(trace)) problems.push(`${DRAFT_TRACE} missing or not an object {requirement: phase}`);
  if (problems.length) return { ok: false, problems, unmapped: [], code: 1 };
  return validateDraft(reqText, draft, trace, cfg.gsd.requirement_id_regex);
}

const summaryUsable = (text) => text !== null && text.trim() !== "" && !text.includes(WRITE_CONTINUE);

// The synthesizer may fail to write the file but return the document inline; then the orchestrator writes it.
// `stale`: the file on disk is from an earlier run (the caller saw it unchanged), so only the reply can supply the summary.
export function summaryHeal(root, reply, { stale = false } = {}) {
  const abs = path.join(root, SUMMARY);
  if (!stale && summaryUsable(readIf(abs))) return { ok: true, healed: false, path: SUMMARY };
  const doc = String(reply ?? "");
  if (SUMMARY_MARKERS.every((m) => doc.includes(m)) && !doc.includes(WRITE_CONTINUE)) {
    const start = doc.search(/^# /m);
    writeTextAtomic(abs, `${(start >= 0 ? doc.slice(start) : doc).trim()}\n`);
    return { ok: true, healed: true, path: SUMMARY };
  }
  const why = stale ? `${SUMMARY} was not written by this run and the reply holds no full summary` : `${SUMMARY} missing, empty or unfinished and the reply holds no full summary`;
  return { ok: false, healed: false, path: SUMMARY, error: why, code: 1 };
}

// The code a quick task may change: the files its plan owns, a directory entry standing for the files under it.
// Planning files are not code; a file the run deleted is not listed (G107).
function quickOwnedFiles(root, phase) {
  const forms = loadConfig(root).adapter.ownership.owns_forms;
  const owns = readPlan(phase, phase.padded)?.owns ?? [];
  return owns.map((entry) => ownsPath(entry, forms)).filter((p) => p !== null && !p.startsWith(".planning/")).flatMap((p) => filesUnder(root, p));
}

// Quick reports use the same status/fingerprint contract as phase verification (GSDF-61).
export function quickVerification(root, dir, action) {
  if (!QUICK_DIR.test(dir)) throw new Error("invalid quick directory");
  const id = dir.split("/").pop().slice(0, 10);
  const phase = { dir: resolveInside(root, dir), padded: id };
  if (action === "fingerprint") return fingerprint(root, phase, [`${dir}/${id}-PLAN.md`, `${dir}/${id}-SUMMARY.md`, ...quickOwnedFiles(root, phase)]);
  const v = readVerification(root, phase);
  return { ...v, code: v.valid && !v.stale ? 0 : 1 };
}

export const slugify = (text, max = 40) =>
  String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/g, "") || "task";

const pad2 = (n) => String(n).padStart(2, "0");

// The base-36 number of a quick name of this day (a task directory or a reservation), 0 for any other name.
const quickNumber = (name, day) => {
  const m = new RegExp(`^${day}-([0-9a-z]{3})(?:-|$)`).exec(name);
  return m ? parseInt(m[1], 36) : 0;
};

const QUICK_DIR = /^\.planning\/quick\/\d{6}-[0-9a-z]{3}-[a-z0-9-]+$/;

// The quick directory as a one-plan phase: id is the dated prefix, the plan file is `<id>-PLAN.md`.
function quickPhase(root, dir) {
  if (!QUICK_DIR.test(dir)) throw new Error("invalid quick directory");
  const id = dir.split("/").pop().slice(0, 10);
  return { id, phase: { dir: resolveInside(root, dir), padded: id } };
}

// Flow verb quick-scope: the plan's owns and its `<automated>` obligations, in the shape the gate verb takes.
// Kit feedback W17. Planning files stay in owns; the code commit drops them.
export function quickScope(root, dir) {
  const { id, phase } = quickPhase(root, dir);
  const plan = readPlan(phase, id);
  if (!plan) throw new Error(`no plan ${dir}/${id}-PLAN.md`);
  const vocab = loadConfig(root).adapter.verify_vocabulary ?? {};
  const verify = plan.tasks.flatMap((t) => t.automated.map((o) => {
    const c = classify(o.command, vocab);
    return { task: t.index, kind: c.kind, command: o.command, target: c.argument || null };
  }));
  return { id, plan: `${dir}/${id}-PLAN.md`, summary: `${dir}/${id}-SUMMARY.md`, owns: plan.owns, title: plan.tasks.map((t) => t.name).find(Boolean) ?? id, verify };
}

// Flow verb quick-changes: dirty paths since HEAD, split into code the plan owns, owned deletions, and everything else
// that is not planning bookkeeping. The code commit takes `code` and `removed`; `unowned` stops it.
export function quickChanges(root, dir) {
  const scope = quickScope(root, dir);
  const prefixes = ownsPrefixes(root);
  const files = [];
  const removed = [];
  const unowned = [];
  for (const e of status(root)) {
    const rel = String(e.path ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
    if (!rel || rel.startsWith(".planning/") || rel.startsWith("_workspace/") || rel.startsWith(".git/")) continue;
    const gone = e.code[0] === "D" || e.code[1] === "D";
    if (owned(rel, scope.owns, prefixes)) (gone ? removed : files).push(rel);
    else unowned.push(rel);
  }
  const uniq = (xs) => [...new Set(xs)].sort();
  return { files: uniq(files), removed: uniq(removed), unowned: uniq(unowned) };
}

const PROGRESS_STAGES = new Set(["open", "executed", "done"]);

// Flow verb quick-progress: the resume record of one quick directory (`<dir>/quick-progress.json`).
// `read` is `{runId, stage}` (both null when absent). A write replaces it. Kit feedback W17.
export function quickProgress(root, dir, action, input) {
  const { phase } = quickPhase(root, dir);
  const abs = path.join(phase.dir, "quick-progress.json");
  if (action === "read") {
    const cur = readJsonIf(abs, null);
    return { runId: cur?.runId ?? null, stage: cur?.stage ?? null };
  }
  if (action !== "write") throw new Error("quick-progress action is read or write");
  const body = JSON.parse(input || "{}");
  const runId = String(body.runId ?? "");
  const stage = String(body.stage ?? "");
  if (!runId) throw new Error("quick-progress needs runId");
  if (!PROGRESS_STAGES.has(stage)) throw new Error("invalid quick-progress stage");
  writeTextAtomic(abs, `${JSON.stringify({ runId, stage })}\n`);
  return { written: `${dir}/quick-progress.json`, runId, stage };
}

// G105: an id is reserved by an exclusive create in .planning/quick/.ids, and the reservation outlives its directory, so a
// removed task never frees its number. Of two concurrent runs only one creates a given reservation; the other moves on.
export function quickDir(root, description, now = new Date()) {
  const day = `${String(now.getFullYear()).slice(2)}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
  const base = path.join(root, ".planning/quick");
  const ids = path.join(base, ".ids");
  fs.mkdirSync(ids, { recursive: true });
  const issued = [...fs.readdirSync(base), ...fs.readdirSync(ids)].reduce((max, name) => Math.max(max, quickNumber(name, day)), 0);
  const slug = slugify(description);
  for (let n = issued + 1; ; n++) {
    const id = `${day}-${n.toString(36).padStart(3, "0")}`;
    const rel = `.planning/quick/${id}-${slug}`;
    try {
      fs.writeFileSync(path.join(ids, id), `${rel}\n`, { flag: "wx" });
      fs.mkdirSync(path.join(root, rel));
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      continue;
    }
    return { id, dir: rel };
  }
}

export function forensicsPath(root, topic, now = new Date()) {
  const date = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  return { path: `.planning/forensics/${date}-${slugify(topic)}.md` };
}
