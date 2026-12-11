// External command machine runs: `paseo reload`; never a daemon start, stop or restart (MACH-12).
import { errText } from "../../ship/.agents/harness/lib/cli.mjs";
import { runArgv } from "../../ship/.agents/harness/lib/proc.mjs";

const RELOAD_TIMEOUT_MS = 60000;

// A .js/.mjs CLI runs through this node.
const argvOf = (cli, args) => (/\.[cm]?js$/i.test(cli) ? [process.execPath, cli, ...args] : [cli, ...args]);

function reason(r) {
  if (r.error) return errText(r.error);
  if (r.timedOut) return "timed out";
  const detail = String(r.stderr || r.stdout).trim().split(/\r?\n/)[0];
  return `exit ${r.code}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
}

export async function paseoReload(env) {
  const cli = env.PASEO_CLI || "paseo";
  const r = await runArgv(argvOf(cli, ["reload"]), { env, timeoutMs: RELOAD_TIMEOUT_MS });
  return r.code === 0 ? { ok: true } : { ok: false, reason: reason(r) };
}

