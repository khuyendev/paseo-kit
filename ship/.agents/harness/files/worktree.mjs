// Kit feedback 128: a worktree agent's session cwd is the main checkout until the daemon honours the
// requested cwd (design note fb14/R128). Relative file-tool paths resolve against the worktree; a write
// outside it is refused. The io guard denies native writes with the same message.
import path from "node:path";
import { absolutePath, canonicalPath, within } from "./targets.mjs";

export const WORKTREE_ENV = "PASEO_HARNESS_WORKTREE";

export function outsideWorktreeMessage(worktree, target) {
  return `refusing write outside the worktree ${worktree}: ${target}`;
}

// The directory relative paths resolve against: the worktree when this agent has one, else the session cwd.
export function pathBase(request) {
  return request?.worktree || request?.cwd;
}

// input.worktree wins; otherwise the stage env. Empty is null (ordinary agents keep the session cwd).
export function worktreePath(input, env = {}) {
  const fromInput = typeof input?.worktree === "string" ? input.worktree.trim() : "";
  const fromEnv = fromInput ? "" : String(env?.[WORKTREE_ENV] ?? "").trim();
  const raw = fromInput || fromEnv;
  return raw ? path.resolve(raw) : null;
}

// True when abs and its canonical file stay inside the worktree. A path that cannot be canonicalised is outside.
export function insideWorktree(abs, worktree) {
  if (!worktree || !abs || !within(abs, worktree)) return false;
  try {
    return within(canonicalPath(abs), worktree);
  } catch {
    return false;
  }
}

// Kit feedback 129: the agent's scratch directories (TMPDIR, TMP, TEMP of its env) stay writable beside the worktree.
export function scratchDirs(env = {}) {
  return [...new Set(["TMPDIR", "TMP", "TEMP"].map((k) => String(env?.[k] ?? "").trim()).filter(Boolean).map((d) => path.resolve(d)))];
}

// True when abs is inside the worktree or one of the scratch directories.
export function writableFor(abs, worktree, scratch = []) {
  return insideWorktree(abs, worktree) || scratch.some((d) => insideWorktree(abs, d));
}

export function assertWorktreeWrite(abs, worktree, shown, scratch = []) {
  if (!worktree) return;
  if (!writableFor(abs, worktree, scratch)) throw new Error(outsideWorktreeMessage(worktree, shown));
}

export { absolutePath };
