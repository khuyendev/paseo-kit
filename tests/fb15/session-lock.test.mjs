// Audit 2026-12-11 (FTOL-15 flake): the harness-files session lock under contention. 12 processes increment one counter
// 15 times each under locked(), starting from a lock a killed process left; any lost update means two holders at once.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { makeTempDir, SHIP_DIR } from "../helpers/temp.mjs";

const PRIVATE_MODULE = pathToFileURL(path.join(SHIP_DIR, ".agents", "harness", "files", "private.mjs")).href;

test("session lock: concurrent holders never overlap, a dead holder's lock is recovered, no lock file is left", async () => {
  const dir = makeTempDir("paseo kit lock race ");
  const counter = path.join(dir, "counter.txt");
  fs.writeFileSync(counter, "0");
  fs.writeFileSync(path.join(dir, "session.lock"), JSON.stringify({ pid: 2 ** 31 - 2, token: "dead" }));
  const worker = path.join(dir, "worker.mjs");
  fs.writeFileSync(worker, `import fs from "node:fs";
import { locked } from ${JSON.stringify(PRIVATE_MODULE)};
const [dir, counter] = process.argv.slice(2);
for (let i = 0; i < 15; i++) {
  locked(dir, () => {
    const n = Number(fs.readFileSync(counter, "utf8"));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
    fs.writeFileSync(counter, String(n + 1));
  });
}
`);
  const runs = Array.from({ length: 12 }, () => new Promise((resolve) => {
    const child = spawn(process.execPath, [worker, dir, counter], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.on("exit", (code) => resolve({ code, err }));
  }));
  for (const r of await Promise.all(runs)) assert.equal(r.code, 0, r.err);
  assert.equal(Number(fs.readFileSync(counter, "utf8")), 12 * 15);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes("session.lock")), []);
});
