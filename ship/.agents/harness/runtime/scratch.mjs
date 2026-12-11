// Kit feedback 129: a scratch directory for agents nobody can approve a temp-file permission for.
// Workflow runs share <runDir>/tmp. Spawn and fanout each get _workspace/_scratch/<name>.
import fs from "node:fs";
import path from "node:path";
import { UsageError } from "../lib/cli.mjs";
import { safeName } from "../lib/paths.mjs";

export const SCRATCH_ENV_KEYS = Object.freeze(["TMPDIR", "TMP", "TEMP"]);

export function runScratch(runDir) {
  return path.join(runDir, "tmp");
}

export function agentScratch(root, name) {
  const leaf = safeName(name);
  // Audit H-7: a dot-only name would resolve to _workspace/_scratch or _workspace itself.
  if (!leaf || /^\.+$/.test(leaf)) throw new UsageError(`agent name '${name}' cannot name a scratch folder`);
  return path.join(root, "_workspace", "_scratch", leaf);
}

export function ensureScratch(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function scratchEnv(dir) {
  return { TMPDIR: dir, TMP: dir, TEMP: dir };
}

// Removes one scratch folder: only a folder directly under _workspace/_scratch (an agent's) or a run's tmp folder.
export function removeScratch(dir) {
  const abs = path.resolve(dir);
  const parent = path.basename(path.dirname(abs));
  const leaf = path.basename(abs);
  const ok = !/^\.*$/.test(leaf) && ((parent === "_scratch" && path.basename(path.dirname(path.dirname(abs))) === "_workspace") || leaf === "tmp");
  if (!ok) throw new Error(`refusing to remove ${dir}: not a scratch folder`);
  fs.rmSync(abs, { recursive: true, force: true });
}
