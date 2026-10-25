// Kit feedback 128 F3: did a worktree agent change the main checkout while it ran? The check reports; it does not revert.
import fs from "node:fs";
import path from "node:path";
import { readJsonIf } from "../lib/io.mjs";
import { pidAlive } from "../lib/proc.mjs";
import { ownerOf, readPorcelain } from "../runtime/worktrees.mjs";
import { RUN_FILES } from "./journal.mjs";

const slash = (p) => String(p).replace(/\\/g, "/");

// Other runs whose runner is still alive. null when the runs directory cannot be read (treat changes as possibly foreign).
export function liveOtherRuns(runsDir, selfId) {
  if (!runsDir) return [];
  let names;
  try {
    names = fs.readdirSync(runsDir);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    return null;
  }
  const ids = [];
  for (const name of names) {
    if (name === selfId) continue;
    let info = null;
    try {
      info = readJsonIf(path.join(runsDir, name, RUN_FILES.run));
    } catch {
      info = null;
    }
    if (info?.status === "running" && pidAlive(info.pid)) ids.push(info.runId ?? name);
  }
  return ids;
}

function ownedByOther(file, worktreeDir, others, runsDir) {
  const base = slash(worktreeDir).replace(/\/$/, "");
  const rel = slash(file);
  if (!rel.startsWith(`${base}/`)) return false;
  const name = rel.slice(base.length + 1).split("/")[0];
  const owner = ownerOf(name, runsDir);
  return owner.kind === "run" && others.includes(owner.id);
}

// Status lines that differ, as repo-relative paths. _workspace/ is never this agent's fault. A path under another live
// run's worktree is that run's. Everything else is listed; when other live runs exist (or the list could not be read)
// those paths are possibly foreign.
export function classifyDrift(before, after, { worktreeDir = ".claude/worktrees", others = [], runsDir = null } = {}) {
  const line = (e) => `${e.code} ${e.path}`;
  const beforeSet = new Set(before.map(line));
  const afterSet = new Set(after.map(line));
  const paths = new Set();
  for (const e of after) if (!beforeSet.has(line(e))) paths.add(e.path);
  for (const e of before) if (!afterSet.has(line(e))) paths.add(e.path);
  const files = [];
  const possiblyForeign = [];
  const unknown = others === null;
  const live = unknown ? [] : others;
  for (const p of [...paths].sort()) {
    const rel = slash(p);
    if (rel === "_workspace" || rel.startsWith("_workspace/")) continue;
    if (!unknown && ownedByOther(rel, worktreeDir, live, runsDir)) continue;
    files.push(p);
    if (unknown || live.length) possiblyForeign.push(p);
  }
  return { files, possiblyForeign };
}

// before is readPorcelain's result from the start of the call. git failure is reported, never treated as clean.
export function mainCheckoutDrift(root, before, { selfId, runsDir, worktreeDir, git } = {}) {
  const prior = before ?? { error: "no status before the agent", entries: [] };
  const after = readPorcelain(root, git);
  if (prior.error || after.error) return { error: prior.error || after.error, files: [], possiblyForeign: [] };
  const others = liveOtherRuns(runsDir, selfId);
  return { error: null, ...classifyDrift(prior.entries, after.entries, { worktreeDir, others, runsDir }) };
}
