// Private per-session state of the file tools (FTOL-14..16): a 0700 directory per Claude session, a session lock
// with stale recovery, ticket retention and budgets, and removal of whole stale session directories. FTOL-15 target
// locks live in the shared state root, one per file, so two sessions never write the same file at once.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJson } from "../lib/io.mjs";
import { HEX64 } from "./tools.mjs";

export const PRIVATE = Object.freeze({
  maxFileBytes: 64 * 1024 * 1024,
  lockWaitMs: 20000, // below the mod's 30 s transport timeout
  lockUnwrittenMs: 10000,
  ticketMs: 3600000,
  budgetBytes: 64 * 1024 * 1024,
  budgetFiles: 384,
  staleSessionMs: 24 * 3600000,
});

const POSIX = process.platform !== "win32";
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export const defaultStateRoot = () => path.join(os.tmpdir(), `paseo-harness-files-${process.getuid?.() ?? "user"}`);

export function identifier(value, what = "transport identifier") {
  if (typeof value !== "string" || !HEX64.test(value)) throw new Error(`invalid ${what}`);
  return value;
}

export const sessionHash = (claudeSessionId) => crypto.createHash("sha256").update(String(claudeSessionId)).digest("hex");

function unsafeOwner(stat) {
  return POSIX && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0);
}

function secureDirectory(dir) {
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`unsafe private state directory ${dir}: not a plain directory`);
  if (unsafeOwner(stat)) throw new Error(`unsafe private state directory ${dir}: another owner or group/other permission bits`);
  const real = fs.realpathSync.native(dir);
  const same = POSIX ? real === path.resolve(dir) : real.toLowerCase() === path.resolve(dir).toLowerCase();
  if (!same) throw new Error(`unsafe private state directory ${dir}: it resolves elsewhere`);
}

export function sessionDirectory(stateRoot, session) {
  secureDirectory(stateRoot);
  const dir = path.join(stateRoot, identifier(session, "session"));
  secureDirectory(dir);
  const now = new Date();
  fs.utimesSync(dir, now, now); // touched by every action: a session dir untouched for 24 h is stale
  return dir;
}

export function readPrivate(file, fallback) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > PRIVATE.maxFileBytes) throw new Error(`unsafe private state file ${path.basename(file)}`);
    if (unsafeOwner(stat)) throw new Error(`unsafe private state file permissions ${path.basename(file)}`);
    return readJson(file);
  } catch (e) {
    if (e.code === "ENOENT" && fallback !== undefined) return fallback;
    throw e;
  }
}

export function writePrivate(file, value) {
  const temp = `${file}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

// the owner pid of a lock, null while not written yet, undefined when the lock is gone
function lockOwner(lock) {
  let text;
  try {
    text = fs.readFileSync(lock, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return undefined;
    throw e;
  }
  try {
    return JSON.parse(text).pid;
  } catch {
    return null;
  }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

// Windows reports a file another process is deleting (delete pending) or has open as EPERM, EACCES or EBUSY: the lock
// is still taken, so a waiter waits instead of failing the operation.
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const busy = (e) => !POSIX && BUSY.has(e?.code);
// A reaper that died inside recoverLock leaves its .reap file; after this long another waiter may reap.
const REAP_STALE_MS = 5000;

// The lock file is created whole: its content (pid and a random token) is written to a private temp file that is then
// hard-linked to the lock name, which fails when the lock exists. No waiter ever sees an empty lock of this kit.
// Returns the token, or null when the lock is held.
function createLock(lock) {
  const token = crypto.randomBytes(16).toString("hex");
  const tmp = `${lock}.${token}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ pid: process.pid, token }), { mode: 0o600, flag: "wx" });
  try {
    fs.linkSync(tmp, lock);
    return token;
  } catch (e) {
    if (e.code === "EEXIST" || busy(e)) return null;
    throw e;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// A process killed inside locked() (Esc on the native Bash call, its timeout) never runs finally. A lock of a dead pid,
// or one left unwritten by an older kit, is removed by one reaper at a time: the reaper takes <lock>.reap, reads the lock
// again and removes it only when it is still stale. Nobody else removes a lock but its live holder, so a lock that a
// waiter re-created in the meantime is never taken away from it (the old rename-aside could, and two writers then held
// the session: two equal fix IDs).
function recoverLock(lock) {
  const reap = `${lock}.reap`;
  try {
    fs.writeFileSync(reap, String(process.pid), { mode: 0o600, flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST" && !busy(e)) throw e;
    try {
      if (e.code === "EEXIST" && Date.now() - fs.statSync(reap).mtimeMs > REAP_STALE_MS) fs.rmSync(reap, { force: true });
    } catch (err) {
      if (err.code !== "ENOENT" && !busy(err)) throw err;
    }
    return false;
  }
  try {
    let owner;
    try {
      owner = lockOwner(lock);
    } catch (e) {
      if (busy(e)) return false;
      throw e;
    }
    if (owner === undefined) return true;
    if (owner === null) {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs < PRIVATE.lockUnwrittenMs) return false;
      } catch (e) {
        if (e.code === "ENOENT") return true;
        if (busy(e)) return false;
        throw e;
      }
    } else if (Number.isSafeInteger(owner) && owner > 0 && alive(owner)) return false;
    try {
      fs.rmSync(lock);
    } catch (e) {
      if (e.code === "ENOENT") return true;
      if (busy(e)) return false;
      throw e;
    }
    return true;
  } finally {
    fs.rmSync(reap, { force: true });
  }
}

// The token of a lock file, undefined when it is gone or unreadable.
function lockToken(lock) {
  try {
    return readJson(lock).token;
  } catch {
    return undefined;
  }
}

export function locked(dir, fn, { lockWaitMs = PRIVATE.lockWaitMs, name = "session.lock" } = {}) {
  const lock = path.join(dir, name);
  const deadline = Date.now() + lockWaitMs;
  let token;
  for (;;) {
    token = createLock(lock);
    if (token) break;
    if (recoverLock(lock)) continue;
    if (Date.now() >= deadline) throw new Error("private session state locked by another running file operation; retry later");
    pause(20);
  }
  try {
    return fn();
  } finally {
    // Only this holder's lock is removed (a lock a reaper judged stale and another waiter re-created is not ours).
    if (lockToken(lock) === token) fs.rmSync(lock, { force: true });
  }
}

// FTOL-15: the lock of one target file is shared by every session, so it lives in the state root, not a session directory
export const targetLock = (key) => `target-${crypto.createHash("sha256").update(key).digest("hex")}.lock`;

// Runs fn holding the lock of each key, taken in the order given (callers sort the keys) so two batches never wait in a
// cycle; one shared deadline covers the whole batch.
export function lockedTargets(stateRoot, keys, fn, { lockWaitMs = PRIVATE.lockWaitMs } = {}) {
  const deadline = Date.now() + lockWaitMs;
  const take = ([key, ...rest]) => {
    if (key === undefined) return fn();
    return locked(stateRoot, () => take(rest), { name: targetLock(key), lockWaitMs: deadline - Date.now() });
  };
  return take(keys);
}

const TICKET_FILE = /^([a-f0-9]{64})\.(?:(request|plan|result|page)\.json|started)$/;

// Ticket files older than 1 h go first; over budget, completed results and pages are evicted oldest first;
// unfinished tickets are never evicted (FTOL-16).
export function sweep(dir) {
  const now = Date.now();
  const kept = [];
  for (const file of fs.readdirSync(dir)) {
    const m = TICKET_FILE.exec(file);
    if (!m) continue;
    const stat = fs.lstatSync(path.join(dir, file));
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`unsafe private ticket file ${file}`);
    if (now - stat.mtimeMs > PRIVATE.ticketMs) fs.rmSync(path.join(dir, file), { force: true });
    else kept.push({ file, token: m[1], done: m[2] === "result" || m[2] === "page", size: stat.size, mtime: stat.mtimeMs });
  }
  let bytes = kept.reduce((s, e) => s + e.size, 0);
  let count = kept.length;
  const over = () => bytes >= PRIVATE.budgetBytes || count >= PRIVATE.budgetFiles;
  for (const entry of kept.filter((e) => e.done).sort((a, b) => a.mtime - b.mtime)) {
    if (!over()) break;
    for (const item of kept.filter((e) => e.token === entry.token && !e.gone)) {
      fs.rmSync(path.join(dir, item.file), { force: true });
      item.gone = true;
      bytes -= item.size;
      count--;
    }
  }
  if (over()) throw new Error("private session transport budget reached by unfinished tickets; finish or recover them, or retry after the one-hour ticket expiry");
}

// whole session directories untouched for 24 h, whichever session's call notices them
export function sweepSessions(stateRoot, current) {
  const now = Date.now();
  for (const name of fs.readdirSync(stateRoot)) {
    if (name === current || !HEX64.test(name)) continue;
    const dir = path.join(stateRoot, name);
    try {
      const stat = fs.lstatSync(dir);
      if (stat.isDirectory() && !stat.isSymbolicLink() && now - stat.mtimeMs > PRIVATE.staleSessionMs) fs.rmSync(dir, { recursive: true, force: true });
    } catch { /* gone meanwhile */ }
  }
}
