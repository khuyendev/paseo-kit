// Planning verbs of the default gsd-plan composition (THIN.md stage 2, kit feedback 87). gsd-plan.js keeps the step order of
// upstream plan-phase, the agent calls, the stops and their answers; what is deterministic lives here, as pure verbs (JSON in,
// one JSON answer out, no record written):
//   plan-args          the run's arguments checked (GSDF-15) and normalised, the settings each revision key hashes, the agent
//                      schemas and the planner markers
//   plan-prompt <kind> an agent prompt of the composition, from the kit templates `.agents/workflows/prompts/plan-*.md`
//   plan-probes        the checker's deterministic probes as issues (upstream step 10 probes)
//   plan-round         one checker round of the revision loop (upstream step 12): the issues that count, the advisories, the
//                      issues forceProceed names
//   plan-force         what forceProceed accepts when the loop stops with issues (upstream "Force proceed")
//   plan-validation    what the validation strategy step means for the run
import fs from "node:fs";
import path from "node:path";
import { fillTemplate, templateFile, templateText } from "./flow-prompt.mjs";
import { readText } from "../../harness/lib/io.mjs";
import { decisionLines, decisionsOf } from "../../harness/lib/owner-answers.mjs";
import { kitHelpers } from "../../harness/workflow/script.mjs";

const { policyBlock, digestLine } = kitHelpers({ shell: null, agent: null });
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isInt13 = (v) => Number.isInteger(v) && v >= 1 && v <= 3;
// Kit feedback 89 F3: words of a promise in a forceProceed reason (a follow-up the reason says will happen).
export const FORCE_PROMISE = /\b(?:will|shall|going to|later|follow[- ]?ups?|todo|remember to|next run|before (?:execut(?:e|ion|ing)|the executors?))\b/i;

// ---- agent schemas and planner markers (contracts of the planner and checker agents) ----
export const OWNER_MARKERS = ["REVISION_CONFLICT", "PHASE SPLIT RECOMMENDED", "SOURCE AUDIT", "CHECKPOINT REACHED", "PLANNING INCONCLUSIVE"];
export const KNOWN_MARKERS = [...OWNER_MARKERS, "PLANNING COMPLETE", "REVISION COMPLETE"];
const PLANNER_SCHEMA = {
  type: "object",
  properties: { marker: { type: "string" }, summary: { type: "string" }, question: { type: "string" }, plans: { type: "array", items: { type: "string" }, description: "with an owner marker: the proposal, one string per proposed split group (PHASE SPLIT RECOMMENDED) or per audit option (SOURCE AUDIT)" }, conflict: { type: "object" }, changes: { type: "array" } },
  required: ["marker"],
};
const ISSUE = { type: "object", properties: { plan: { type: ["string", "null"] }, dimension: { type: "string" }, severity: { type: "string" }, required_property: { type: "string" }, description: { type: "string" }, evidence: { type: "string" }, fix_hint: { type: "string" } }, required: ["severity", "required_property", "description"] };
const CHECKER_SCHEMA = { type: "object", properties: { issues: { type: "array", items: ISSUE } }, required: ["issues"] };
export const SCHEMAS = Object.freeze({ planner: PLANNER_SCHEMA, checker: CHECKER_SCHEMA });

// GSDF-18: per-run overrides pass as model/effort (the engine records the roles the calls resolved to).
function roleOpts(overrides, role) {
  const o = overrides[role] ?? {};
  const out = { role };
  if (o.model) out.model = o.model;
  if (o.effort) out.effort = o.effort;
  return out;
}
const ROLES = ["planner", "checker"];
const EXISTING = ["revise", "keep"];

// ---- plan-args (GSDF-15): every check runs before the first agent, in this order; the first problem is the answer ----
// `policy`: the composition policies the script resolved (each gsd.* key overridden by its argument); `gsd`: the kit settings.
export function planArgs(root, { args = {}, policy = {}, gsd: g = {}, adapter = {} } = {}) {
  const a = isObj(args) ? args : {};
  const failed = (reason) => ({ status: "failed", reason, code: 1 });
  const { mode, tracer, reversibilityGates, maxCheckIterations, planReview } = policy;
  const roleOverrides = a.roles ?? {};
  if (!["plan", "gaps"].includes(mode)) return failed(`mode must be plan or gaps, not ${mode}`);
  if (!isInt13(maxCheckIterations)) return failed(`maxCheckIterations must be an integer 1..3, not ${maxCheckIterations}`);
  // Upstream step 6: plans on disk are revised (add more plans), kept as they are, or replanned from scratch.
  if (a.existing !== undefined && !EXISTING.includes(a.existing)) return failed(`existing must be revise or keep, not ${JSON.stringify(a.existing)}`);
  if (a.existing !== undefined && a.replan) return failed("replan plans the phase from scratch; it cannot go with existing");
  if (a.forceProceed !== undefined && !String(a.forceProceed?.reason ?? "").trim()) return failed("forceProceed needs a non-empty reason");
  // Kit feedback 89 F3: the accepted issues are records gsd-execute stops on until the owner answers them; a reason that promises
  // a follow-up (which nothing would track) is refused.
  const promise = a.forceProceed !== undefined ? FORCE_PROMISE.exec(String(a.forceProceed.reason)) : null;
  if (promise) return failed(`forceProceed reason promises a follow-up ("${promise[0]}"); the accepted issues are recorded (ph gsd accepted list) and gsd-execute stops before their plans until the owner confirms or resolves each one, so the reason says only why they are accepted now`);
  // Kit feedback 71: forceProceed.issues names the checker issues the owner accepts; without it every issue left at the stop is accepted.
  const forcedIssues = a.forceProceed?.issues ?? null;
  if (forcedIssues !== null && (!Array.isArray(forcedIssues) || !forcedIssues.length || forcedIssues.some((i) => !i || typeof i !== "object" || !(i.plan === null || (typeof i.plan === "string" && i.plan.trim())) || typeof i.dimension !== "string" || !i.dimension.trim()))) return failed("forceProceed.issues needs a non-empty list of {plan (a plan id, null for a phase-level issue), dimension}");
  if (a.reviewGuidance !== undefined && (typeof a.reviewGuidance !== "string" || !a.reviewGuidance.trim())) return failed("reviewGuidance needs non-empty text");
  if (a.skipResearch && typeof a.researchSkipReason !== "string") return { status: "needs-owner", stage: "Research", reason: "skipResearch needs a researchSkipReason", code: 1 };
  // G017: the effective settings each gated judgment reads, hashed into its revision key (`--settings`): the plans key takes the
  // planning settings, the checked key those and the checker's (tracer_extra_files and files_per_plan only when set).
  const roleOf = (name) => ({ ...(g.roles?.[name] ?? {}), ...(roleOverrides[name] ?? {}) });
  const planning = { tracer, reversibilityGates, granularity: policy.granularity, plan_limits: g.plan_limits, stack_skill: adapter.stack_skill ?? null };
  const tracerExtraFiles = g.tracer_extra_files;
  const settings = {
    plans: planning,
    checked: { ...planning, checker: roleOf("checker"), maxCheckIterations, ...(tracerExtraFiles ? { tracerExtraFiles } : {}), ...(g.files_per_plan ? { filesPerPlan: g.files_per_plan } : {}) },
  };
  return {
    status: "ok", mode, tracer, reversibilityGates, maxCheckIterations, planReview, existing: a.existing ?? null, replan: a.replan === true,
    roleOverrides, roles: Object.fromEntries(ROLES.map((r) => [r, roleOpts(roleOverrides, r)])), forcedIssues, tracerExtraFiles, settings, schemas: SCHEMAS, ownerMarkers: OWNER_MARKERS, knownMarkers: KNOWN_MARKERS,
  };
}

// ---- plan-prompt <kind> ----
// A plan template is rendered like `prompt <name>`, plus one rule for its optional parts: a paragraph whose variables are all empty
// strings is left out (never the whole template), else a line whose variables are all empty strings is left out.
const VAR = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;
const allEmpty = (text, vars) => {
  const names = [...text.matchAll(VAR)].map((m) => m[1]);
  return names.length > 0 && names.every((n) => vars[n] === "");
};
export function dropEmpty(text, vars) {
  const paragraphs = text.split("\n\n");
  return (paragraphs.length > 1 ? paragraphs.filter((p) => !allEmpty(p, vars)) : paragraphs).map((p) => p.split("\n").filter((l) => !allEmpty(l, vars)).join("\n")).join("\n\n");
}
export function renderPlanTemplate(root, name, vars) {
  const { rel, file } = templateFile(root, name);
  if (!fs.existsSync(file)) throw new Error(`prompt template ${rel} not found`);
  try {
    return fillTemplate(dropEmpty(templateText(readText(file)), vars), vars).text;
  } catch (e) {
    throw new Error(`prompt ${name}: ${e.message}`);
  }
}

const json = (v) => JSON.stringify(v);
const bullets = (list) => list.map((e) => `- ${typeof e === "string" ? e : JSON.stringify(e)}`).join("\n");
const planPathOf = (ctx) => (id) => `${ctx.phaseDir}/${id}-PLAN.md`;
// Kit feedback 99 F1: the owner's decisions of the phase (`ph gsd decide`, owner-answers.json), one line each; empty without any.
const decisionsText = (root, ctx) => decisionLines(decisionsOf(path.join(root, ctx.phaseDir)));
function planningContext(root, ctx, mode) {
  const limits = ctx.planLimits ?? {};
  return renderPlanTemplate(root, "plan-context", {
    phase: `${ctx.N}${ctx.phaseName ? ` (${ctx.phaseName})` : ""}`, phaseDir: ctx.phaseDir, mode, contextFile: `${ctx.phaseDir}/${ctx.nn}-CONTEXT.md`, decisions: decisionsText(root, ctx),
    research: ctx.approvedResearch ? `${ctx.approvedResearch} (approved research)` : "research: NONE approved",
    requirements: ctx.reqIds?.length ? ctx.reqIds.join(", ") : "none declared", instructions: (ctx.instructions ?? []).join(", ") || "none", stackSkill: ctx.stackSkill ?? "none",
    tracer: String(ctx.tracer), reversibilityGates: String(ctx.reversibilityGates), granularity: String(ctx.granularity),
    tasksPerPlan: String(limits.tasks_per_plan), plansPerPhase: String(limits.plans_per_phase), wavesPerPhase: String(limits.waves_per_phase),
    validationSkipped: ctx.validation?.skipped ?? "", validationPath: ctx.validation?.path ?? "",
  });
}
const PLANNER_TAIL = (root, ctx, d) => ({ policy: policyBlock(ctx.approvedResearch ?? null), returnNote: renderPlanTemplate(root, "plan-return", {}), digest: digestLine(d.key, d.digest) });

const KINDS = {
  // Upstream step 8: the one planner of the phase writes every PLAN file (standard), or the gap-closure plans (gap_closure, --gaps).
  // `existing` lists the plans on disk the planner revises and adds to (upstream step 6, "Add more plans"); empty: a fresh phase.
  plan: (root, ctx, d) => {
    const P = planPathOf(ctx);
    const gaps = d.mode === "gap_closure";
    return renderPlanTemplate(root, gaps ? "plan-gaps" : "plan-write", {
      context: planningContext(root, ctx, d.mode), specless: renderPlanTemplate(root, "plan-specless", {}), phase: String(ctx.N), phaseDir: ctx.phaseDir, nn: ctx.nn,
      first: String(d.nextNo ?? 1).padStart(2, "0"), existing: (d.existing ?? []).map(P).join(", "),
      ...(gaps ? { report: `${ctx.phaseDir}/${ctx.nn}-VERIFICATION.md`, gaps: json(d.gaps ?? []) } : {}),
      ...PLANNER_TAIL(root, ctx, { key: d.key ?? "plans", digest: d.digest }),
    });
  },
  // Upstream step 12: the same planner revises the plans for the checker's issues.
  revise: (root, ctx, d) => renderPlanTemplate(root, "plan-revise", {
    context: planningContext(root, ctx, "revision"),
    revision: renderPlanTemplate(root, "plan-revision", { plans: (d.plans ?? []).map(planPathOf(ctx)).join(", ") || "none", issues: json(d.issues ?? []), iteration: String(d.iteration ?? 1), max: String(d.max ?? 3), count: String((d.issues ?? []).length) }),
    ...PLANNER_TAIL(root, ctx, d),
  }),
  // The planner's repair turn for the errors `ph gsd verify plan-structure` reported (the kit's stand-in for the planner's own validate_plan step).
  fix: (root, ctx, d) => renderPlanTemplate(root, "plan-fix", { plan: planPathOf(ctx)(d.id), errors: `\n${bullets(d.errors)}`, ...PLANNER_TAIL(root, ctx, d) }),
  // Upstream step 10: one fresh read-only checker over the phase's plans (or the gap plans).
  checker: (root, ctx, d) => {
    const f = d.filesPerPlan;
    const t = f && d.tracerExtraFiles;
    return renderPlanTemplate(root, "plan-checker", {
      phase: String(ctx.N), goal: ctx.goal ?? "", plans: d.live.map(planPathOf(ctx)).join(", "), context: planningContext(root, ctx, d.gapScoped ? "gap_closure" : "standard"),
      filesWarning: f ? String(f.warning) : "", filesBlocker: f ? String(f.blocker) : "", tracerWarning: t ? String(f.warning + d.tracerExtraFiles) : "", tracerBlocker: t ? String(f.blocker + d.tracerExtraFiles) : "",
      probeFile: d.probeFile, carried: bullets(d.carried ?? []), policy: policyBlock(ctx.approvedResearch ?? null), digest: digestLine("checked", d.checked),
    });
  },
};
export const PROMPT_KINDS = Object.freeze(Object.keys(KINDS));

/** Flow verb `plan-prompt <kind>` {ctx, ...data} -> {kind, text}. */
export function planPrompt(root, kind, input = {}) {
  const build = Object.hasOwn(KINDS, kind) ? KINDS[kind] : null;
  if (!build) throw new Error(`unknown plan prompt '${kind}'; one of ${PROMPT_KINDS.join(", ")}`);
  const { ctx, ...data } = input;
  if (!isObj(ctx) || typeof ctx.phaseDir !== "string" || typeof ctx.nn !== "string") throw new Error("plan-prompt needs ctx {N, nn, phaseDir, ...}");
  return { kind, text: build(root, ctx, data) };
}

// ---- plan-probes: the checker's deterministic probes (GSDF-26, upstream step 10) ----
// A probe that could not look (exit 69) is a carried warning (`unresolvable`): no revision can answer it, so it never counts.
const PROBES = [["verify-command-paths", "warning"], ["verify-failure-directions", "warning"], ["owns", "blocker"]];
export const PROBE_NAMES = Object.freeze(PROBES.map(([p]) => p));
/** Flow verb `plan-probes` {runs: {<probe>: {code, json}}} -> {found}. */
export function planProbes(root, { runs = {} } = {}) {
  const found = [];
  for (const [probe, defaultSev] of PROBES) {
    const r = runs[probe] ?? { code: 69, json: null };
    if (r.code === 69) { found.push({ probe, dimension: probe, severity: "warning", unresolvable: true, description: `${probe} could not look: ${r.json?.reason ?? r.json?.error ?? "exit 69"}` }); continue; }
    const items = ["commands", "probes", "findings", "problems", "errors", "issues"].flatMap((k) => (Array.isArray(r.json?.[k]) ? r.json[k] : []));
    for (const it of items) {
      const sev = String(probe === "owns" ? "blocker" : it.severity ?? defaultSev).toLowerCase();
      if (["none", "ok", "info", ""].includes(sev)) continue;
      const description = typeof it === "string" ? it : it.detail ?? it.message ?? it.description ?? JSON.stringify(it);
      found.push({ probe, dimension: probe, plan: it.plan ?? null, severity: sev === "warning" ? "warning" : "blocker", required_property: `${probe} probe passes`, description, ...(it.fix ? { fix: it.fix } : {}) });
    }
  }
  return { found };
}

// ---- plan-round (upstream step 12): one checker round ----
// Upstream counts BLOCKER + WARNING entries (an unknown severity is a BLOCKER); INFO entries are advisories. An issue that
// forceProceed.issues names ({plan, dimension}) is accepted: taken out of the count and never sent to the planner (kit feedback 71).
const dimensionOf = (i) => String(i.dimension || i.probe || "").trim().toLowerCase();
const sevOf = (i) => { const s = String(i.severity ?? "").toLowerCase(); return s === "info" ? "info" : s === "warning" ? "warning" : "blocker"; };
const keyOf = (scope, i) => (i.plan && (scope ?? []).includes(i.plan) ? i.plan : null);
/** Flow verb `plan-round` {issues (the checker's), probes, scope, forced} -> {count, blockers, warnings, issues, advisories, carried, accepted}. */
export function planRound(root, { issues = [], probes = [], scope = [], forced = null } = {}) {
  const advisories = [];
  const carried = [];
  const accepted = [];
  const counted = [];
  for (const raw of [...issues, ...probes]) {
    const i = { ...raw, severity: sevOf(raw) };
    if (i.severity === "info") { advisories.push({ lane: i.probe ? "probe" : "checker", plan: i.plan ?? null, description: i.description }); continue; }
    if (i.unresolvable) { carried.push(`${i.probe ?? "checker"}${i.plan ? ` (${i.plan})` : ""}: ${i.description}`); continue; }
    const plan = keyOf(scope, i);
    if (forced?.some((f) => f.plan === plan && f.dimension.trim().toLowerCase() === dimensionOf(i))) { accepted.push({ plan, dimension: dimensionOf(i), description: i.description ?? "" }); continue; }
    counted.push(i);
  }
  const blockers = counted.filter((i) => i.severity === "blocker").length;
  return { count: counted.length, blockers, warnings: counted.length - blockers, issues: counted, advisories, carried, accepted };
}

// ---- plan-force (upstream step 12 "Force proceed"): the loop stopped with `remaining` issues ----
// forceProceed {reason} alone accepts every remaining issue (mode all); with issues it accepts only those it names, and a remaining
// issue it does not name stops the run again (`uncovered`). `accepted`: the named issues the rounds met. The answer of a stop is the
// forceProceed.issues list that would cover what is left.
export function planForce(root, { remaining = [], accepted = [], force = null, scope = [] } = {}) {
  const naming = (list) => [...new Map(list.map((i) => [`${i.plan}\0${i.dimension}`, i])).values()];
  const left = remaining.map((i) => ({ plan: keyOf(scope, i), dimension: dimensionOf(i), description: i.description ?? "" }));
  const answer = naming([...(force?.issues ?? []).map((f) => ({ plan: f.plan, dimension: f.dimension.trim().toLowerCase() })), ...left.map(({ plan, dimension }) => ({ plan, dimension }))]);
  if (!force) return left.length ? { stop: "stuck", answer } : { passed: true };
  if (left.length && force.issues) return { stop: "uncovered", answer, accepted };
  const all = left.length > 0;
  const unique = [...new Map([...accepted, ...left].map((x) => [`${x.plan}\0${x.dimension}\0${x.description}`, x])).values()];
  if (!unique.length) return { passed: true };
  const unused = (force.issues ?? []).filter((f) => !unique.some((x) => x.plan === f.plan && x.dimension === f.dimension.trim().toLowerCase()));
  const lines = unique.map((x) => `${x.plan ?? "phase"}${x.dimension ? ` [${x.dimension}]` : ""}: ${x.description}`);
  return { passed: true, override: { reason: force.reason, mode: all && !force.issues ? "all" : "issues", remaining: left, accepted: unique, ...(unused.length ? { unused } : {}) }, lines, warnAll: all && !force.issues };
}

// ---- plan-validation (kit feedback 70): what the validation strategy step means for the run ----
// `strategy` is the answer of the flow verb validation-strategy (null when it did not run: `off` names why the composition turned
// the step off, or no research was approved). The checker is told in the planning context whether Dimension 8 applies
// (`validation.path`) or is skipped, and why.
export function planValidation(root, { off = null, approvedResearch = null, strategy = null } = {}) {
  const skipped = (why, extra = {}) => ({ validation: { skipped: why }, report: null, warnings: [], log: null, commit: null, ...extra });
  if (off) return skipped(off);
  if (!approvedResearch || !strategy) return skipped("no approved research in this run");
  const report = { status: strategy.status, ...(strategy.path ? { path: strategy.path } : {}) };
  if (["no-research", "no-section"].includes(strategy.status)) return skipped("the approved research has no Validation Architecture section", { report, warnings: [`validation: ${approvedResearch} has no Validation Architecture section; no VALIDATION.md was written and Dimension 8 is skipped`] });
  const written = ["written", "refreshed"].includes(strategy.status);
  return {
    validation: { path: String(strategy.path) }, report,
    warnings: strategy.stale ? [`validation: ${strategy.path} was rendered from an older ${approvedResearch}; it is already validated or edited, so it was kept (update it by hand or delete it to render again)`] : [],
    log: written ? `validation strategy ${strategy.status}: ${strategy.path}` : `validation strategy kept: ${strategy.path}`, commit: written ? strategy.path : null,
  };
}

export const PLAN_VERBS = Object.freeze(["plan-args", "plan-prompt", "plan-probes", "plan-round", "plan-force", "plan-validation"]);
