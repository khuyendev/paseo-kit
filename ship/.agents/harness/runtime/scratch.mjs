// Kit feedback 129: a scratch directory for agents nobody can approve a temp-file permission for.
// Workflow runs share <runDir>/tmp. Spawn and fanout each get _workspace/_scratch/<name>.
import fs from "node:fs";
import path from "node:path";
import { safeName } from "../lib/paths.mjs";

export const SCRATCH_ENV_KEYS = Object.freeze(["TMPDIR", "TMP", "TEMP"]);

export function runScratch(runDir) {
  return path.join(runDir, "tmp");
}

export function agentScratch(root, name) {
  return path.join(root, "_workspace", "_scratch", safeName(name));
}

export function ensureScratch(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function scratchEnv(dir) {
  return { TMPDIR: dir, TMP: dir, TEMP: dir };
}

export function removeScratch(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}
