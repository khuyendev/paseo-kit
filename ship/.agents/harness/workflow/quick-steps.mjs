// The gate and code commit of a quick task (kit feedback W17). The composition (gsd-quick.js) calls `quickSteps(run).finish()`
// after the executor: the same gate a plan gets in gsd-execute (flow verb `gate`: build, the plan's verify obligations, the
// suite), then the same fix-round verbs (`exec-fixers`, `exec-round-end`, `exec-fix-reply`) up to the composition's
// `gsd.max_verify_rounds`, then one code commit of the plan's owns. A step returns its stop; it never decides the run.
// Policies arrive as values (THIN.md): rounds, verifies, attempts, minutes, code (commit_policy.code), effort. No clock.

export function quickSteps(kit, run) {
  const { flow, gsd, log, phase, renderPrompt, fatal, digestLine, policyBlock, parallel } = kit;
  const { dir, id, description, agents: A, policy: P } = run;
  const FIX = { type: "object", properties: { status: { type: "string" }, evidence: { type: "string" }, taskResults: { type: "array" } }, required: ["status"] };
  const EXEC = { type: "object", properties: { taskResults: { type: "array" }, deviations: { type: "array" }, requests: { type: "array" } }, required: ["taskResults"] };
  const GATE_RED = { verb: "fix-and-rerun", command: "fix the failing files by hand, then rerun with the same args" };

  async function call(prompt, { judges = {}, ...opts } = {}) {
    const identity = await flow(["digest"], judges);
    if (identity.code !== 0 || !identity.json?.hash) throw new Error("agent input digest unavailable");
    const researchPolicy = prompt.includes("<research_input_policy>") ? "" : policyBlock(null);
    return kit.call([prompt, researchPolicy, digestLine("stage", identity.json.hash)].filter(Boolean).join("\n\n"), opts);
  }
  async function scope() {
    const r = await flow(["quick-scope", dir]);
    if (r.code !== 0 || !r.json?.id) return { stop: { status: "failed", reason: r.json?.error ?? "quick scope unavailable" } };
    return { scope: r.json };
  }
  async function changes() {
    const r = await flow(["quick-changes", dir]);
    if (r.code !== 0 || !r.json) throw new Error(r.json?.error ?? "quick changes unavailable");
    return r.json;
  }
  const named = (c) => [...(c.files ?? []), ...(c.removed ?? []), ...(c.unowned ?? [])];
  async function runGate(sc) {
    phase("Gate");
    const r = await flow(["gate", dir], { waveId: `quick-${id}`, plans: [{ id, owns: sc.owns ?? [], verify: sc.verify ?? [] }] });
    if (!r.json || r.json.status === "error") return { green: false, failureCount: 1, failures: [{ step: "gate", outcome: "failed", excerpt: r.json?.error ?? "gate failed to run" }], byPlan: {}, unplaced: [], evidence: null };
    for (const n of r.json.notes ?? []) log(`gate: ${n}`);
    log(`gate quick-${id} ${r.json.green ? "green" : `red (${r.json.failureCount})`}`);
    return r.json;
  }
  const failureText = (list) => (list ?? []).map((f) => `- ${f.step ?? "gate"}${f.plan ? ` (plan ${f.plan})` : ""}: ${f.outcome ?? "failed"}\n${String(f.excerpt ?? "").split(/\r?\n/).map((l) => `    ${l}`).join("\n")}`).join("\n");
  async function gateStop(reason, cur, answer = GATE_RED, stage = "Gate") {
    const c = await changes();
    const files = named(c);
    return { stop: { status: "needs-owner", stage, reason: `${reason}; uncommitted: ${files.join(", ") || "none"}`, answer, failures: cur?.failures ?? [], evidence: cur?.evidence ?? null, uncommitted: files, options: [answer.command, "stop"] } };
  }
  async function allowance(tests) {
    const r = await flow(["exec-fix-allowance"], { attempts: P.attempts, files: tests });
    if (!Number.isInteger(r.json?.runs)) throw new Error("fix run allowance unavailable");
    return String(r.json.runs);
  }
  async function fixOne(sc, job, round, cur) {
    const tests = job.tests ?? [];
    const runtime = { tests: tests.length ? JSON.stringify(tests) : "", command: JSON.stringify((await flow(["test-command"])).json?.argv ?? []), attempts: await allowance(tests), minutes: String(P.minutes) };
    const dg = digestLine(`fix:${job.id ?? "integration"}`, (await flow(["digest"], { owns: sc.owns ?? [] })).json?.hash ?? "none");
    if (job.kind === "integration") {
      const prompt = await renderPrompt("integration-fix", { files: JSON.stringify(job.files), failures: failureText(job.placed), ...runtime, digest: dg });
      const opts = { label: `quick-gate-integration-${round}`, agentType: A.fixer, role: "fixer", schema: FIX, ...(P.effort ? { effort: P.effort } : {}) };
      return { id: null, kind: "integration", ...(await call(prompt, opts)) };
    }
    const prompt = await renderPrompt("executor-fix", { round: String(round), plan: id, failures: failureText(job.failures), requests: "", evidence: String(cur.evidence ?? ""), ...runtime, digest: dg });
    return { id, kind: "executor", ...(await call(prompt, { label: `quick-gate-fix-${round}`, agentType: A.executor, role: "executor", schema: EXEC, session: "executor:quick" })) };
  }
  async function fixRounds(sc, first) {
    let cur = first;
    let stall = { prev: first.failureCount ?? 0, noDrop: 0 };
    const rounds = P.rounds;
    for (let round = 1; !cur.green && round <= rounds; round++) {
      const crashes = (cur.failures ?? []).filter((f) => f.crash?.signature);
      if (crashes.length) return gateStop(`${crashes.map((f) => `${f.step} crashed: ${f.crash.signature}`).join("; ")}; no fixer runs`, cur, { verb: "rerun", command: "rerun with the same args after freeing memory or bounding test concurrency" });
      const ck = (cur.failures ?? []).find((f) => f.needsOwner?.stage === "Checks");
      if (ck) return gateStop(ck.needsOwner.reason, cur, { verb: "allow", command: ck.needsOwner.options?.[0] ?? GATE_RED.command }, "Checks");
      const route = (await flow(["exec-fixers"], { gate: cur, plans: [id], worktreeMode: false, trees: [], verifies: P.verifies === true })).json;
      if (!route?.plans?.length && !route?.files?.length) return gateStop(route?.fileless ? `${route.fileless} gate failure(s) name no file, so no fixer can own them` : "no fixer owns the failing files", cur);
      const jobs = route.plans.map((p) => () => fixOne(sc, p, round, cur));
      if (route.files.length) jobs.push(() => fixOne(sc, { kind: "integration", files: route.files, placed: route.placed, tests: route.tests }, round, cur));
      const results = await parallel(jobs);
      const soft = [];
      const decisions = [];
      for (const r of results) {
        if (!r) return gateStop("a fix call failed to run", cur);
        const who = r.id ? `plan ${r.id}` : "the integration fixer";
        if (r.result === null) {
          if (fatal(r.reason)) return gateStop(`fix call of ${who} failed: ${r.reason}`, cur, { verb: "rerun", command: "rerun after the reset" });
          soft.push({ id: r.id, why: `fix call of ${who} returned nothing${r.reason ? ` (${r.reason})` : ""}` });
          continue;
        }
        if (r.kind === "executor") {
          const bad = (r.result.taskResults ?? []).find((t) => t.status === "partial" || t.status === "blocked");
          if (bad) decisions.push({ id: r.id, decision: bad });
        } else if (r.result.status !== "fixed") {
          const reply = (await flow(["exec-fix-reply"], { reply: r.result })).json ?? {};
          if (!reply.unverifiedOnly) soft.push({ id: r.id, why: `${who} unresolved${r.result.evidence ? `: ${r.result.evidence}` : ""}` });
        }
      }
      log(`fix quick-${id} round ${round}`);
      cur = await runGate(sc);
      const end = (await flow(["exec-round-end"], { decisions, soft, gate: cur, done: cur.green === true, stall })).json ?? {};
      for (const l of end.logs ?? []) log(l);
      if (end.stuck) return gateStop(end.stuck.reason, cur);
      if (end.still) return gateStop(`the quick gate is red after fix round ${round}: ${end.still}`, cur);
      stall = end.stall ?? stall;
      if (end.stalled) return gateStop(`verify-fix stalled: ${cur.failureCount} failures did not drop over 2 rounds`, cur);
    }
    return { gate: cur };
  }
  async function commitCode(sc) {
    const c = await changes();
    const files = named(c);
    if (c.unowned.length) return gateStop(`changes outside the plan's owns: ${c.unowned.join(", ")}`, { evidence: null, failures: [] }, GATE_RED, "Commit");
    if (!c.files.length && !c.removed.length) return { sha: null, uncommitted: files };
    const line = String(description ?? sc.title ?? id).split(/\r?\n/)[0].trim().slice(0, 60) || id;
    // per-plan names the plan, as execute's feat(<id>); per-wave names the quick task. One commit either way.
    const subject = P.code === "per-plan" ? `feat(${id}): ${line}` : `feat(quick-${id}): ${line}`;
    const r = await gsd(["commit", `${subject}\n\nPlan: ${id}`, ...(c.files.length ? ["--files", ...c.files] : []), ...(c.removed.length ? ["--files-removed", ...c.removed] : [])]);
    if (!r.json?.committed) return gateStop(`code commit of ${id} failed: ${r.json?.error ?? r.json?.reason ?? `exit ${r.code}`}`, { evidence: null, failures: [] }, GATE_RED, "Commit");
    log(`commit ${subject}`);
    return { sha: r.json.hash };
  }
  async function finish() {
    const got = await scope();
    if (got.stop) return got;
    const sc = got.scope;
    let cur = await runGate(sc);
    if (!cur.green) {
      const fr = await fixRounds(sc, cur);
      if (fr.stop) return fr;
      cur = fr.gate;
    }
    if (!cur.green) return gateStop(`the quick gate is red after ${P.rounds} fix rounds`, cur);
    const cm = await commitCode(sc);
    if (cm.stop) return { stop: { ...cm.stop, evidence: cm.stop.evidence ?? cur.evidence } };
    return { evidence: cur.evidence, commit: cm.sha };
  }
  return { finish };
}
