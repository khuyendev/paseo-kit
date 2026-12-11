// The model the gateway really served (audit 2026-12-11). A provider alias such as `claude-opus[1m]` names no version:
// the gateway answers with the version it routes to (`claude-opus-5-5`), and Claude Code writes that id in the
// `message.model` of every assistant line of its session transcript, <CLAUDE_CONFIG_DIR>/projects/<cwd slug>/<session>.jsonl.
// Read-only and best effort: a missing transcript or an unreadable line gives null, never an error.
import fs from "node:fs";
import path from "node:path";
import { homeDir } from "../platform.mjs";
import { workerProviderEnv } from "./plugins.mjs";

const SYNTHETIC = "<synthetic>";

// Claude Code's project folder name for a cwd: every character outside [A-Za-z0-9] becomes "-".
export const projectSlug = (cwd) => String(cwd).replace(/[^A-Za-z0-9]/g, "-");

export function transcriptPath(configDir, sessionId, cwd) {
  if (!configDir || !/^[A-Za-z0-9-]+$/.test(String(sessionId ?? ""))) return null;
  const projects = path.join(configDir, "projects");
  const name = `${sessionId}.jsonl`;
  if (cwd) {
    const direct = path.join(projects, projectSlug(cwd), name);
    if (fs.existsSync(direct)) return direct;
  }
  let dirs;
  try {
    dirs = fs.readdirSync(projects, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const file = path.join(projects, d.name, name);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/**
 * {last, counts} of the served model ids in a transcript, counting assistant lines stamped at or after `sinceMs`
 * (all lines when omitted); null when the file is missing or holds no served id.
 */
export function servedModelsIn(file, sinceMs = null) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const counts = {};
  let last = null;
  for (const line of text.split("\n")) {
    if (!line.includes('"assistant"')) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const id = e?.type === "assistant" ? e.message?.model : null;
    if (typeof id !== "string" || !id || id === SYNTHETIC) continue;
    if (sinceMs !== null && !(Date.parse(e.timestamp ?? "") >= sinceMs)) continue;
    counts[id] = (counts[id] ?? 0) + 1;
    last = id;
  }
  return last ? { last, counts } : null;
}

// The served models of a Paseo agent snapshot: its Claude session id, cwd and provider config dir.
export function servedModelsOf(agent, { env = process.env, sinceMs = null } = {}) {
  const sessionId = agent?.persistence?.sessionId ?? agent?.runtimeInfo?.sessionId ?? null;
  if (!sessionId) return null;
  const providerEnv = workerProviderEnv(agent.provider, env);
  const configDir = providerEnv.CLAUDE_CONFIG_DIR || path.join(homeDir(env), ".claude");
  const file = transcriptPath(configDir, sessionId, agent.cwd);
  return file ? servedModelsIn(file, sinceMs) : null;
}
