export const meta = {
  name: "gsd-plan",
  description: "GSD phase planning as upstream plan-phase: research decision, validation strategy, one planner for the phase, plan checker and revision loop, coverage gates, STATE record and handoff (standard or gap closure)",
  phases: [
    { title: "Preconditions" }, { title: "Smoke build" }, { title: "Plan" }, { title: "Checker" }, { title: "Plan review" }, { title: "Dependencies" }, { title: "Handoff" },
  ],
};
// The default planning composition (kit feedback 87, THIN.md) in the order of upstream plan-phase: preconditions, research decision
// (5.1), validation strategy (5.5), one gsd-planner for the whole phase (8), the plan checker (10), the revision loop of the same
// planner (12), requirements and decision coverage (13, 13a), the STATE record (13b) and the handoff gsd-execute reads. Each stop
// names its verb; an owner decision is `ph gsd decide`, never a CONTEXT edit. Prompt texts are kit templates; bookkeeping is in verbs.
const RERUN = "node .agents/harness/ph.mjs workflow --name gsd-plan --args-file _workspace/args/gsd-plan.json";
const answers = {
  rerun: (what) => ({ verb: "rerun", command: `${what ? `${what}, then ` : ""}${RERUN} (same args)` }),
  decide: (what, args = null, flag = "") => ({ verb: "decide", ...(args ? { args } : {}), command: `record the owner's decision on ${what} with node .agents/harness/ph.mjs gsd decide ${N}${flag} --text "<the decision>"${args ? `, set ${JSON.stringify(args)} in the args file` : ""}, then ${RERUN}` }),
  args: (args, what) => ({ verb: "args", args, command: `${what}: set ${JSON.stringify(args)} in the args file, then ${RERUN}` }),
  forceProceed: (issues) => ({ verb: "forceProceed", args: { forceProceed: { reason: "<why the owner accepts them>", issues } }, command: `if the owner accepts these issues, set forceProceed {reason, issues} in the args file, then ${RERUN}` }),
  guidance: () => ({ verb: "reviewGuidance", args: { reviewGuidance: "<the owner's answer to the issues>" }, command: `set reviewGuidance (the owner's answer) in the args file, then ${RERUN}` }),
  fix: (what) => ({ verb: "fix-and-rerun", command: `${what}, then ${RERUN} (same args)` }),
  workflow: (name, what) => ({ verb: "workflow", command: `${what}: run ${name}, then ${RERUN} (same args)` }),
};
const CHECKER_OPTIONS = ["force proceed (rerun with forceProceed {reason})", "record an owner decision (ph gsd decide) and rerun with existing revise", "abandon"];
const REVIEW_OPTIONS = ["give reviewGuidance and rerun", "record the owner's decision with ph gsd decide and rerun", "disable plan review (planReview false) and rerun"];

const rawCall = call;
call = async (prompt, { judges = {}, ...opts } = {}) => {
  // GSDF-03: bind judgments and repairs to the files and owned paths the call judges (`judges`) and to the adapter settings.
  const identity = await flow(["digest"], judges);
  if (identity.code !== 0 || !identity.json?.hash) throw new Error("agent input digest unavailable");
  const researchPolicy = prompt.includes("<research_input_policy>") ? "" : policyBlock(null);
  prompt = [prompt, researchPolicy, digestLine("stage", identity.json.hash)].filter(Boolean).join("\n\n");
  return rawCall(prompt, opts);
};
// A null reply of the checker is retried once; a quota or auth failure is not.
const callTwice = async (prompt, opts) => { const r = await call(prompt, opts); return r.result === null && !fatal(r.reason) ? call(prompt, opts) : r; };

// ---- arguments (GSDF-15): every check runs before the first agent (verb plan-args) ----
const a = args ?? {};
const phaseDir = a.phaseDir;
if (typeof phaseDir !== "string" || !PHASE_DIR_RE.test(phaseDir)) return { status: "failed", reason: `phaseDir must match ${PHASE_DIR_RE.source}` };
const cfg = await loadCfg();
const g = cfg.gsd;
// Composition policies (kit feedback 87, RF): the gsd.* settings this script reads, each overridden by its argument.
const policy = { mode: a.mode ?? "plan", tracer: a.tracer ?? true, reversibilityGates: a.reversibilityGates ?? true, granularity: g.granularity, maxCheckIterations: a.maxCheckIterations ?? g.max_check_iterations, planReview: a.planReview ?? g.plan_review };
const A = (await flow(["plan-args"], { args: a, policy, gsd: g, adapter: cfg.adapter })).json ?? {};
if (A.status === "needs-owner") return needsOwner("Research", A.reason, { answer: answers.args({ researchSkipReason: "<why research is skipped>" }, "give the reason research is skipped") });
if (A.status !== "ok") return { status: "failed", reason: A.reason ?? `plan-args: ${A.error ?? "no answer"}` };
const { mode, tracer, maxCheckIterations, planReview, roleOverrides, roles, forcedIssues, tracerExtraFiles, schemas: S } = A;
const N = phaseNumber(phaseDir);
const nn = phaseDir.split("/").pop().split("-")[0];
const P = (name) => `${phaseDir}/${nn}-${name}`;
const planPath = (id) => `${phaseDir}/${id}-PLAN.md`;
const gapMode = mode === "gaps";
const markerOf = (r) => String(typeof r === "string" ? r : r?.marker ?? "");
const ownerMarker = (r) => A.ownerMarkers.find((m) => markerOf(r).includes(m)) ?? null;
const knownMarker = (r) => A.knownMarkers.some((m) => markerOf(r).includes(m));
// The agent definition of each role: the adapter's, else the kit's; planner and checker stay apart (GSDF-35).
const agents = { planner: cfg.adapter.agents?.planner ?? "gsd-planner", checker: cfg.adapter.agents?.checker ?? "gsd-plan-checker" };
const [warnings, advisories] = [[], []];
let [handEdits, validationReport, mapDrift, researchUse] = [null, null, null, "used existing"];
const result = (status, extra = {}) => ({ status, phaseDir, mode, warnings, advisories, ...(mapDrift?.advisory ? { mapDrift } : {}), ...(handEdits ? { handEdits } : {}), ...(validationReport ? { validation: validationReport } : {}), ...extra });
const owner = (stage, reason, extra = {}) => result("needs-owner", { stage, reason, ...extra });
const failedCall = (what, reason) => result("failed", { reason: `${what}${reason ? `: ${reason}` : " returned nothing"}` });
// Kit feedback 99 F1: an owner marker is answered with `ph gsd decide`; the rerun revises the plans on disk for the decision.
const ownerStop = (stage, r) => owner(stage, `planner returned ${ownerMarker(r)}`, { marker: ownerMarker(r), question: r?.question ?? r?.summary ?? null, summary: r?.summary ?? null, plans: r?.plans ?? null, conflict: r?.conflict ?? null, options: ["record the owner's decision (ph gsd decide) and rerun with existing revise", "change CONTEXT with gsd-discuss and rerun", "abandon"], answer: answers.decide(`the planner's ${ownerMarker(r)} (its question, conflict or proposal)`, { existing: "revise" }) });
// G017: the settings each revision key hashes (plan-args): a changed role or limit reruns the judgments it decides.
const settingsDigest = {};
for (const [key, value] of Object.entries(A.settings)) settingsDigest[key] = await sha(JSON.stringify(value));
if (Object.values(settingsDigest).some((h) => !h)) return result("failed", { reason: "settings digest unavailable" });

// ---- preconditions (GSDF-16, GSDF-33, upstream 1.5, 2, 4) ----
phase("Preconditions");
const found = (await gsd(["find-phase", N])).json;
// Kit feedback 68 (gsd.review_metrics, measurement only): what changed by hand since the last record goes to the log and the result.
const handScan = g.review_metrics ? await gsd(["hand-edit", "scan", phaseDir]) : null;
if (handScan?.code === 0 && (handScan.json?.pending?.length || handScan.json?.candidates?.length)) {
  const { pending = [], candidates = [], ask } = handScan.json;
  handEdits = { pending, candidates, ...(ask ? { ask } : {}) };
  for (const e of pending) log(`hand edit ${e.id} (${e.key}): ${e.files.join(", ")}`);
  if (ask) log(`warning: ${pending.length} hand edits since the last record; ${ask}`);
  for (const c of candidates) log(`warning: ${c}`);
}
// G010: the number names the phase directory; a phaseDir with another slug would plan into a stale directory.
if (found?.directory && found.directory !== phaseDir) return result("refused", { reason: `phaseDir ${phaseDir} is not the directory of phase ${N} (${found.directory}); pass ${found.directory}` });
// Upstream 1.5 closed-phase gate: a COMPLETE phase is replanned only with force.
if (found?.status === "COMPLETE" && !a.force) return result("refused", { reason: `phase ${N} is complete (see ${P("VERIFICATION.md")}); pass force to replan it` });
if (found?.status === "COMPLETE") log(`warning: ======== replanning COMPLETE phase ${N} (force) ========`);
const open = await discussOpen(phaseDir, nn);
if (open) return owner("Discuss", open, { answer: answers.workflow(`gsd-discuss ${N}`, "finish the discussion") });
// G084: a blocking anti-pattern row without its three answers sends the phase back to discuss now, not to a stop at execute.
const anti = await flow(["anti-patterns", phaseDir]);
if (anti.code !== 0) return owner("Discuss", `blocking anti-patterns lack their three written answers in ${anti.json?.answersFile ?? `${phaseDir}/.continue-here.answers.json`}: ${(anti.json?.unanswered ?? [anti.json?.error ?? "check failed"]).join(", ")}; run gsd-discuss ${N} to write them (it reads CONTEXT)`, { rows: anti.json?.unanswered ?? [], answer: answers.workflow(`gsd-discuss ${N}`, "write the three answers of each blocking anti-pattern") });
// Upstream 5.1: research is used when it exists; gsd.research off (upstream research_enabled false) skips it; gap mode never researches.
const research = await gsd(["research", "status", phaseDir]);
let approvedResearch = null;
if (gapMode) {
  if (research.code === 0) approvedResearch = P("RESEARCH.md");
  else researchUse = "skipped";
} else if (a.skipResearch) {
  if (!String(a.researchSkipReason ?? "").trim()) return owner("Research", "skipResearch needs a non-empty researchSkipReason", { answer: answers.args({ researchSkipReason: "<why research is skipped>" }, "give the reason research is skipped") });
  log(`research skipped: ${a.researchSkipReason}`);
  researchUse = "skipped";
} else if (research.code === 0) approvedResearch = P("RESEARCH.md");
else if (!g.research) {
  log(`research skipped: gsd.research is off (research ${research.json?.status ?? "missing"})`);
  researchUse = "skipped";
} else return owner("Research", `research is ${research.json?.status ?? (research.code === 66 ? "missing" : "not complete")}; run gsd-research or pass skipResearch with a reason`, { answer: answers.workflow(`gsd-research ${N}`, "research the phase (or set skipResearch with researchSkipReason)") });
const roadmapPhase = (await gsd(["roadmap", "get-phase", N])).json ?? {};
const reqIds = roadmapPhase.requirements ?? [];
if (!reqIds.length) log(`warning: ROADMAP lists no requirement IDs for phase ${N}; the coverage gate decides later`);
// Upstream 5.65: codebase map drift is advice only at plan time; planning goes on with or without a refresh.
mapDrift = (await flow(["map-drift"], {})).json ?? {};
for (const l of mapDrift.logs ?? []) log(l);
if (mapDrift.advisory) advisories.push(mapDrift.advisory);
// F50: with adapter.commands.smoke_builds, every declared verification target builds once before the planner runs.
if (cfg.adapter.commands.smoke_builds?.length) {
  phase("Smoke build");
  const smoke = await gsd(["check", "smoke"]);
  if (smoke.code !== 0) return owner("Smoke build", smoke.json?.reason ?? `smoke build check exit ${smoke.code}`, { builds: (smoke.json?.builds ?? []).filter((b) => b.status !== "passed"), options: ["install the missing toolchain component or fix the build, then rerun", "remove the target from adapter.commands.smoke_builds, then rerun", "abandon"], answer: answers.fix("install the missing toolchain component or fix the build until `ph gsd check smoke` passes") });
  phase("Preconditions");
}
let verification = null;
if (gapMode) {
  verification = await gsd(["verification", "status", phaseDir]);
  if (verification.json?.status !== "gaps_found") return result("refused", { reason: `gap planning needs verification status gaps_found, not ${verification.json?.status ?? `exit ${verification.code}`}` });
}

// ---- shared steps ----
// What every prompt is told about the phase; the verb plan-prompt renders the kit templates prompts/plan-*.md.
const ctx = { N, nn, phaseDir, phaseName: roadmapPhase.phase_name, goal: roadmapPhase.goal, approvedResearch, reqIds, instructions: cfg.adapter.instructions ?? [], stackSkill: cfg.adapter.stack_skill ? `.claude/skills/${cfg.adapter.stack_skill}/SKILL.md` : null, tracer, reversibilityGates: A.reversibilityGates, granularity: g.granularity, planLimits: g.plan_limits, validation: null };
async function promptFor(kind, data) {
  const r = await flow(["plan-prompt", kind], { ctx, ...data });
  if (r.code !== 0 || typeof r.json?.text !== "string") throw new Error(r.json?.error ?? `plan-prompt ${kind}: exit ${r.code}`);
  return r.json.text;
}
// The revisions keys: `plans` (the planner's output and what it was written from), `checked` (a passing check), `handoff`.
const hashOf = async (...key) => (await gsd(["revisions", "hash", phaseDir, ...key])).json?.hash ?? "none";
const holds = async (...key) => (await gsd(["revisions", "check", phaseDir, ...key])).code === 0;
const record = (...key) => gsd(["revisions", "record", phaseDir, ...key]);
const PLANS = () => ["plans", "--settings", settingsDigest.plans];
const CHECKED = () => ["checked", "--settings", settingsDigest.checked];
// G125: a call's stage digest covers the files it judges: CONTEXT, the plan files and their owned paths.
const planOwns = async (id) => (await gsd(["frontmatter", "get", planPath(id), "owns"])).json?.value ?? [];
const plansJudges = async (ids) => ({ files: [P("CONTEXT.md"), ...ids.map(planPath)], owns: (await Promise.all(ids.map(planOwns))).flat() });
// Upstream step 8 and step 12: one planner session writes and revises every plan of the phase.
const plannerOpts = async (label, ids) => ({ label, session: "planner", agentType: agents.planner, schema: S.planner, ...roles.planner, judges: await plansJudges(ids) });
// Kit feedback 88: `ph workflow stop <runId>` stops the run at its next boundary (before a checker round after the first, where the
// round's revisions are recorded); a rerun with the same args keeps the recorded plans and goes on.
async function pauseAsked(stage, where, at = {}) {
  const r = await flow(["stop-requested"]);
  if (!r.json?.stop) return null;
  log(`stop request of run ${r.json.runId} (${r.json.at}) seen: paused ${where}`);
  return result("paused", { stage, reason: `stop requested${r.json.reason ? ` (${r.json.reason})` : ""}: paused ${where}`, pausedAt: { by: "stop-request", ...at }, answer: answers.rerun("") });
}
async function commitDocs(message, paths) { const c = g.commit_policy.docs ? await gsd(["commit", message, "--files", ...paths]) : { code: 0 }; if (c.code !== 0) log(`warning: docs commit failed: ${c.json?.error ?? c.stderr ?? c.code}`); }
// The plans of this run's scope: every plan of the phase, or in gap mode the gap_closure plans not executed yet.
const index = async () => (await gsd(["phase-plan-index", N])).json?.plans ?? [];
const scopeOf = (list) => (gapMode ? list.filter((p) => p.gap_closure === true && !p.has_summary) : list).map((p) => p.id);

// ---- validation strategy (upstream 5.5, kit feedback 70): <NN>-VALIDATION.md rendered by the verb; the checker is told whether Dimension 8 applies ----
const strategy = g.validation_strategy && approvedResearch && !gapMode ? await flow(["validation-strategy", phaseDir]) : null;
if (strategy && (strategy.code !== 0 || !strategy.json?.status)) return result("failed", { reason: `validation strategy: ${strategy.json?.error ?? strategy.stderr ?? `exit ${strategy.code}`}` });
const vs = (await flow(["plan-validation"], { off: g.validation_strategy ? null : "gsd.validation_strategy is off", approvedResearch, strategy: strategy?.json ?? null })).json;
[ctx.validation, validationReport] = [vs.validation, vs.report];
warnings.push(...vs.warnings);
if (vs.log) log(vs.log);
if (vs.commit) await commitDocs(`docs(phase-${N}): add validation strategy`, [vs.commit]);

// ---- plans (upstream 6 and 8): one planner writes every plan of the phase (or the gap-closure plans) ----
phase("Plan");
let before = await index();
let scopeIds = scopeOf(before);
// Upstream 6: plans on disk are revised and added to, kept as they are, or replanned from scratch. The plans this flow recorded
// (nothing changed since: inputs, plan files, planning settings) are kept without asking.
let action = "write";
if (scopeIds.length) {
  if (A.replan) action = "replan";
  else if (A.existing) action = A.existing;
  else if (await holds(...PLANS())) action = "keep";
  else return owner("Plan", `phase ${N} already has ${gapMode ? "gap plans not executed" : "plans"} (${scopeIds.join(", ")}), and they or their inputs changed since gsd-plan recorded them`, { plans: scopeIds, options: ["revise them for the current inputs and add plans where needed (existing revise)", "keep them as they are; the checker judges them (existing keep)", "replan from scratch (replan true)"], answer: answers.args({ existing: "revise" }, "revise the plans on disk (or set existing keep, or replan true)") });
}
if (action === "keep") log(`plans kept: ${scopeIds.join(", ")}${A.existing === "keep" ? " (existing keep)" : " (unchanged since recorded)"}`);
if (action === "replan") {
  // Executed plans (with a SUMMARY) and, in gap mode, every plan outside the gap scope stay; the rest moves to superseded/.
  const keep = before.filter((p) => !scopeIds.includes(p.id) || p.has_summary).map((p) => p.id);
  for (const m of (await gsd(["supersede", phaseDir, "--keep", keep.join(",")])).json?.moved ?? []) log(`superseded ${typeof m === "string" ? m : m.from ?? JSON.stringify(m)}`);
  before = await index();
  scopeIds = scopeOf(before);
}
// Kit feedback 99 F2: research Open Questions that ask the owner for a scope decision go to the owner before the planner writes.
if (action !== "keep" && approvedResearch && !gapMode) {
  const q = await gsd(["research", "questions", N]);
  if (q?.code === 1 && q.json?.open?.length) return owner("Discuss", `the research Open Questions ask the owner for a scope decision before planning: ${q.json.open.map((x) => `${x.n}. ${x.title}`).join("; ")}`, { questions: q.json.open, answer: answers.decide(`each question (one decision per question: ${q.json.open.map((x) => x.n).join(", ")})`, null, " --question <n>") });
}
if (action !== "keep") {
  const existing = action === "revise" ? scopeIds : [];
  const nextNo = Math.max(0, ...before.map((p) => Number(String(p.id).split("-").pop()) || 0)) + 1;
  const { result: r, reason } = await call(await promptFor("plan", { mode: gapMode ? "gap_closure" : "standard", existing, nextNo, gaps: verification?.json?.gaps ?? [], key: "plans", digest: await hashOf(...PLANS()) }), await plannerOpts("planner", existing));
  if (fatal(reason)) return failedCall("planner", reason);
  if (ownerMarker(r)) return ownerStop("Plan", r);
  scopeIds = scopeOf(await index());
  // Upstream 9a: no recognised marker with plans on disk goes on (the structure check decides); none on disk is inconclusive.
  if (!scopeIds.length) return r === null ? failedCall("planner", reason) : owner("Plan", "planner returned no recognised marker and wrote no plan (inconclusive)", { options: ["rerun", "adjust CONTEXT", "abandon"], answer: answers.rerun("") });
  if (!knownMarker(r)) log("planner: no recognised marker; the structure check decides");
}
const stopped = await structure(scopeIds);
if (stopped) return stopped;
if (action !== "keep" || !(await holds(...PLANS()))) await record(...PLANS());
log(`plans: ${scopeIds.join(", ")}`);

// ---- plan checker and revision loop (upstream 10-12) ----
phase("Checker");
let override = null;
let checkerUse = "passed";
if (action === "keep" && (await holds(...CHECKED()))) {
  log("checker skipped: plans unchanged since the last passing check");
  checkerUse = "unchanged since passed";
} else {
  const checked = await checkerLoop();
  if (checked.stop) return checked.stop;
  override = checked.override ?? null;
  if (override) checkerUse = "passed with override";
  await record(...CHECKED());
}

// ---- optional plan review (GSDF-37) ----
if (planReview) {
  phase("Plan review");
  const pr = await workflow("gsd-plan-review", { phaseDir, plans: scopeIds, roles: roleOverrides, researchPath: approvedResearch, guidance: a.reviewGuidance ?? null, planSettings: settingsDigest.plans });
  // The owner answers here and reruns: reviewGuidance goes to the review prompts, a `ph gsd decide` decision is read by them too.
  const stop = { stage: "Plan review", reason: pr?.reason ?? "plan review did not converge", issues: pr?.issues ?? [], conflict: pr?.conflict ?? null, counts: pr?.counts ?? [] };
  if (pr?.status !== "converged") return pr?.status === "failed" ? result("failed", stop) : result("needs-owner", { ...stop, options: REVIEW_OPTIONS, answer: answers.guidance() });
  for (const s of pr.structure ?? []) setStructureWarnings(s.plan, s.warnings);
  advisories.push(...(pr.issues ?? []).map((x) => ({ lane: "plan-review", plan: x.plan ?? null, severity: x.severity, description: x.description })));
}

// ---- coverage, STATE and handoff (upstream 13, 13a, 13b, 13c; GSDF-29, GSDF-36) ----
phase("Handoff");
const cov = await gsd(["check", "coverage", N]);
if (cov.code !== 0) return owner("Handoff", "coverage gate failed", { coverage: cov.json, options: ["re-plan to cover them (recommended)", "move the requirement or decision to a later phase", "tag the decision informational"], answer: answers.args({ existing: "revise" }, "re-plan the phase so every requirement and decision is covered") });
// G022: with adapter.dependency_probe, the dependencies the plans declare must resolve together before the handoff writes waves.
if (cfg.adapter.dependency_probe) {
  phase("Dependencies");
  const dep = await gsd(["check", "dependencies", N, "--plans", scopeIds.join(",")]);
  phase("Handoff");
  if (dep.code !== 0) return owner("Dependencies", dep.json?.reason ?? `dependency check exit ${dep.code}`, { output: dep.json?.output ?? null, dependencies: dep.json?.dependencies ?? [], options: ["edit the dependency lines of the plans or the probe, then rerun", "give guidance and rerun with existing revise", "abandon"], answer: answers.fix("edit the `<path>: dependency` lines of the plans (or the probe) until the dependencies resolve together") });
}
// A gap handoff covers the gap plans only (`handoff/gap-*`), the one gsd-execute --gaps-only reads (upstream --gaps-only).
const h = await gsd(["handoff", N, ...(gapMode ? ["--plans", scopeIds.join(","), "--prefix", "gap"] : [])]);
if (h.code !== 0) return result("failed", { reason: `handoff refused: ${h.json?.error ?? h.json?.errors?.join?.("; ") ?? h.code}`, errors: h.json?.errors ?? [] });
for (const w of h.json?.warnings ?? []) warnings.push(`handoff: ${typeof w === "string" ? w : JSON.stringify(w)}`);
await record("handoff");
const total = ((await gsd(["phase-plan-index", N])).json?.plans ?? []).length || scopeIds.length;
await gsd(["state", "planned-phase", "--phase", N, "--plans", String(total)]);
await gsd(["roadmap", "annotate-dependencies", N]);
await commitDocs(`docs(${N}): ${gapMode ? "gap-closure plans" : "plans"} for phase ${N}`, scopeIds.map(planPath));
return result("planned", { coverage: cov.json, waves: h.json?.waves ?? [], planRevision: h.json?.planRevision ?? null, sharedChanges: h.json?.sharedChanges ?? [], plans: scopeIds, research: researchUse, verification: checkerUse, ...(override ? { override } : {}) });

// Plan-structure warnings do not block (plan-checks.mjs:78); a check replaces the warnings of its plan.
function setStructureWarnings(id, list) {
  const prefix = `plan-structure (${id}): `;
  for (let i = warnings.length - 1; i >= 0; i--) if (warnings[i].startsWith(prefix)) warnings.splice(i, 1);
  for (const w of list ?? []) warnings.push(`${prefix}${typeof w === "string" ? w : JSON.stringify(w)}`);
}
// Each plan passes `ph gsd verify plan-structure` (the kit's stand-in for the planner's validate_plan step); the planner session gets
// one repair turn with the exact errors, a second failure fails the run.
async function structure(ids) {
  for (const id of ids) {
    const verify = async () => { const st = await gsd(["verify", "plan-structure", planPath(id)]); setStructureWarnings(id, st.json?.warnings); return st; };
    let st = await verify();
    if (st.code === 0) continue;
    const { result: r, reason } = await call(await promptFor("fix", { id, errors: st.json?.errors ?? [st.json?.error ?? `exit ${st.code}`], key: "plans", digest: await hashOf(...PLANS()) }), await plannerOpts(`fix-${id}`, [id]));
    if (fatal(reason)) return failedCall(`structure fixer ${id}`, reason);
    if (ownerMarker(r)) return ownerStop("Plan", r);
    st = await verify();
    if (st.code !== 0) return result("failed", { reason: `plan ${id} still fails verify plan-structure`, errors: st.json?.errors ?? [] });
  }
  return null;
}
// The deterministic probes (verb plan-probes) over the scope's plans (upstream step 10).
async function countProbes() {
  const plans = gapMode ? ["--plans", scopeIds.join(",")] : [];
  const runs = { "verify-command-paths": await gsd(["check", "verify-command-paths", N, ...plans]), "verify-failure-directions": await gsd(["check", "verify-failure-directions", N, ...plans]), owns: await gsd(["check", "owns", N, ...plans]) };
  return (await flow(["plan-probes"], { runs })).json?.found ?? [];
}
// Upstream 10-12: a fresh read-only checker each iteration; the issues (BLOCKER + WARNING, probes included) go to the same planner
// session; at most maxCheckIterations checks; a count that does not fall stops the loop as stalled; REVISION_CONFLICT stops it for
// the owner. Kit feedback 64 (gsd.review_metrics): the findings and their fates are recorded when the loop ends.
async function checkerLoop() {
  const ledger = new Map();
  let [prev, accepted, last, outcome] = [Infinity, [], 0, "open"];
  const probeFile = `${phaseDir}/checker-probes.json`;
  try {
    for (let iter = 1; ; iter++) {
      const pause = iter > 1 ? await pauseAsked("Checker", `before checker round ${iter}`, { round: iter }) : null;
      if (pause) return { stop: pause };
      const probes = await countProbes();
      await flow(["write", probeFile], JSON.stringify({ iteration: iter, probes }, null, 2));
      const filesPerPlan = (await gsd(["check", "owns", N])).json?.files_per_plan;
      // The carried warnings (plan-structure, validation, earlier probes that could not look) and this round's unresolvable probes.
      const carried = [...warnings, ...probes.filter((x) => x.unresolvable).map((x) => `${x.probe}: ${x.description}`)];
      const c = await callTwice(await promptFor("checker", { live: scopeIds, gapScoped: gapMode, filesPerPlan, tracerExtraFiles, probeFile, carried, checked: await hashOf(...CHECKED()) }), { label: `checker-${iter}`, agentType: agents.checker, readOnly: true, schema: S.checker, judges: await plansJudges(scopeIds), ...roles.checker });
      if (c.result === null) return { stop: failedCall("plan checker", c.reason) };
      const round = (await flow(["plan-round"], { issues: c.result.issues ?? [], probes, scope: scopeIds, forced: forcedIssues })).json;
      last = iter;
      for (const i of round.issues) {
        const k = `${i.plan ?? ""}\0${String(i.dimension || i.probe || "").toLowerCase()}\0${i.required_property ?? i.description}`;
        if (!ledger.has(k)) ledger.set(k, { id: `K${ledger.size + 1}`, plan: i.plan ?? null, class: i.dimension || i.probe || "checker", severity: i.severity, blocking: i.severity === "blocker", description: String(i.description ?? "").slice(0, 300), last: iter });
        else ledger.get(k).last = iter;
      }
      for (const x of round.accepted) if (!accepted.some((y) => y.plan === x.plan && y.dimension === x.dimension && y.description === x.description)) accepted.push(x);
      log(`checker iteration ${iter}: ${round.blockers} blockers, ${round.warnings} warnings${round.accepted.length ? `, ${round.accepted.length} accepted by forceProceed` : ""}`);
      if (!round.count || iter >= maxCheckIterations || round.count >= prev) {
        // The round's advisories and carried warnings are shown once, with the result.
        advisories.push(...round.advisories);
        warnings.push(...round.carried.map((w) => `checker: ${w}`));
        const why = !round.count ? null : iter >= maxCheckIterations ? `checker cap ${maxCheckIterations} reached with ${round.count} issues` : `stalled: ${round.count} issues, not below ${prev}`;
        const s = await settle(round.issues, why, accepted);
        if (s.override) outcome = "carried";
        return s;
      }
      prev = round.count;
      log(`Revision iteration ${iter}/${maxCheckIterations} -- ${round.blockers} blockers, ${round.warnings} warnings`);
      const { result: r, reason } = await call(await promptFor("revise", { plans: scopeIds, issues: round.issues, iteration: iter, max: maxCheckIterations, key: "plans", digest: await hashOf(...PLANS()) }), await plannerOpts(`revise-${iter}`, scopeIds));
      if (fatal(reason)) return { stop: failedCall(`planner revision (checker iteration ${iter})`, reason) };
      if (ownerMarker(r)) { outcome = markerOf(r).includes("REVISION_CONFLICT") ? "conflict" : "open"; return { stop: ownerStop("Checker", r) }; }
      if (r === null) return { stop: failedCall(`planner revision (checker iteration ${iter})`, reason) };
      scopeIds = scopeOf(await index());
      const s = await structure(scopeIds);
      if (s) return { stop: s };
      await record(...PLANS());
    }
  } finally {
    if (g.review_metrics && last) {
      const findings = [...ledger.values()].map(({ last: at, ...f }) => { const fate = at < last ? "applied" : outcome; return { ...f, confirmed: f.blocking && fate === "applied", fate }; });
      const w = await flow(["prereview-record", phaseDir], { stage: "checker", runId, mode, findings });
      log(w.code !== 0 ? `warning: checker review record not written: ${(w.json?.errors ?? [w.json?.error ?? `exit ${w.code}`]).join("; ")}` : `review metrics: ${w.json.record}`);
    }
  }
}
// The end of the loop (upstream 12 "Force proceed", GSDF-28): passed, a stop, or what forceProceed accepts (kit feedback 71: only the
// {plan, dimension} issues it names, or with `{reason}` alone every issue left); the run writes it to STATE and accepted-issues.json (89).
async function settle(remaining, why, accepted) {
  const f = (await flow(["plan-force"], { remaining, accepted, force: a.forceProceed ? { reason: a.forceProceed.reason, issues: forcedIssues } : null, scope: scopeIds })).json;
  if (f.stop === "stuck") return { stop: owner("Checker", why, { issues: remaining, options: CHECKER_OPTIONS, answer: answers.forceProceed(f.answer) }) };
  if (f.stop === "uncovered") return { stop: owner("Checker", `${why}; forceProceed.issues does not name every issue left`, { issues: remaining, accepted: f.accepted, options: ["rerun with forceProceed {reason, issues} naming these issues too (plan and dimension)", "record an owner decision (ph gsd decide) and rerun with existing revise", "abandon"], answer: answers.forceProceed(f.answer) }) };
  return applyOverride(f);
}
async function applyOverride(f) {
  if (!f.override) return { passed: true };
  const saved = await gsd(["state", "override", "--phase", N], { reason: a.forceProceed.reason, issues: f.lines });
  const kept = saved.code === 0 ? await flow(["accepted-record", phaseDir], { run: runId, reason: a.forceProceed.reason, issues: f.override.accepted }) : saved;
  if (kept.code !== 0) return { stop: failedCall(saved.code !== 0 ? "state override failed" : "accepted-issue record failed", kept.json?.error ?? `exit ${kept.code}`) };
  if (f.warnAll) warnings.push("forceProceed without issues accepted every issue left at the checker stop; name them with forceProceed.issues [{plan, dimension}] to accept only those");
  log(`override: ${f.override.accepted.length} accepted issues; proceeding (${a.forceProceed.reason})`);
  return { passed: true, override: f.override };
}
