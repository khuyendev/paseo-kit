// Waves (GSDC-26) and the executor-neutral handoff (GSDC-27) of the PLAN files a phase has.
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "../lib/io.mjs";
import { sha256, textDigest } from "../lib/hash.mjs";
import { done, fail, rel } from "./common.mjs";
import { classify, ownsPath } from "./adapter-hooks.mjs";
import { planIds, planPath, readPlans, sharedLinePath, summaryPath } from "./planning.mjs";
import { ownershipProblems, waveOverlaps } from "./plan-checks.mjs";
import { loadRequirements } from "./requirements.mjs";

// --- waves (GSDC-26) ---

export function waveCheck(g, phase, subset) {
  const all = new Set(planIds(phase));
  const ids = subset ?? [...all];
  const plans = readPlans(phase, ids);
  const errors = [];
  const warnings = [];
  for (const id of ids) if (!all.has(id)) errors.push(`unknown plan ${id}`);
  const inSet = new Map(plans.map((p) => [p.id, p]));
  for (const p of plans) {
    if (p.error) errors.push(`${p.id}: frontmatter parse error: ${p.error}`);
    for (const d of p.dependsOn) {
      const dep = inSet.get(d);
      if (dep) {
        if (dep.wave >= p.wave) errors.push(`${p.id}: depends on ${d}, which is not in an earlier wave`);
      } else if (!subset || !all.has(d)) errors.push(`${p.id}: depends on unknown plan ${d}`);
    }
    if (p.wave > 1 && !p.dependsOn.length) warnings.push(`${p.id}: wave ${p.wave} with empty depends_on`);
  }
  const forms = g.cfg.adapter.ownership.owns_forms;
  for (const pr of waveOverlaps(plans, (p) => p.owns.map((e) => ownsPath(e, forms)).filter(Boolean))) errors.push(pr.message);
  const waves = [...new Set(plans.map((p) => p.wave))].sort((a, b) => a - b).map((w) => ({ wave: w, plans: plans.filter((p) => p.wave === w).map((p) => p.id) }));
  return { waves, errors, warnings, plans };
}

export const wavesVerb = (g, phase, subset) => {
  const r = waveCheck(g, phase, subset);
  return done({ waves: r.waves, errors: r.errors, warnings: r.warnings }, r.errors.length ? 1 : 0);
};

// --- handoff (GSDC-27) ---

const isTracer = (plan) => plan.tasks.some((t) => t.type === "tracer") || plan.fm.tracer === true;

export const planRevision = (plans) => sha256(plans.map((p) => `${p.id}\0${textDigest(p.text)}\n`).join(""));

function summaryOwns(forms, summaryRel) {
  const form = forms.find((f) => f.maps_to === "<path>") ?? { prefix: "Path:" };
  return `${form.prefix}${summaryRel}`;
}

// noTracerSplit: keep each plan wave whole (no tracer segment first).
export async function handoff(g, phase, { subset, prefix, noTracerSplit = false }) {
  if (prefix !== undefined && !/^[a-z0-9-]+$/.test(prefix)) throw fail("--prefix takes lower-case letters, digits and dashes");
  const w = waveCheck(g, phase, subset);
  const { problems } = await ownershipProblems(g, w.plans);
  const tracerErrors = [];
  for (const p of w.plans) if (isTracer(p) && p.dependsOn.length) tracerErrors.push(`${p.id}: tracer plan depends on ${p.dependsOn.join(", ")}`);
  const limit = g.cfg.gsd.plan_limits.tasks_per_plan;
  const overLimit = w.plans.filter((p) => p.tasks.length > limit).map((p) => `${p.id}: ${p.tasks.length} tasks > gsd.plan_limits.tasks_per_plan ${limit} (split the plan)`);
  const refused = [...w.errors, ...problems.map((x) => x.message), ...tracerErrors, ...overLimit];
  if (refused.length) return done({ status: "refused", errors: refused, waves: [] }, 1);
  const mode = g.cfg.gsd.execution_mode;
  const segments = [];
  for (const wave of w.waves) {
    const plans = wave.plans.map((id) => w.plans.find((p) => p.id === id));
    const tracers = plans.filter((p) => isTracer(p));
    if (!noTracerSplit && mode === "per-wave" && tracers.length && tracers.length < plans.length) {
      segments.push({ planWave: wave.wave, plans: tracers, tracer: true });
      segments.push({ planWave: wave.wave, plans: plans.filter((p) => !tracers.includes(p)), tracer: false });
    } else segments.push({ planWave: wave.wave, plans, tracer: tracers.length > 0 });
  }
  const revision = planRevision(readPlans(phase));
  const reqs = loadRequirements(g.codeRoot);
  const role = g.cfg.gsd.roles.executor ?? {};
  const dir = path.join(phase.dir, "handoff");
  const own = /^w(\d+)\.args\.json$/;
  const pre = prefix ? `${prefix}-` : "";
  const out = [];
  segments.forEach((seg, i) => {
    const k = i + 1;
    const waveId = `${prefix ?? `gsd-${phase.padded}`}-w${k}`;
    const tasks = seg.plans.map((p) => {
      const summary = rel(g.codeRoot, summaryPath(phase, p.id));
      return {
        key: `plan-${p.id}`,
        plan: p.id,
        planPath: rel(g.codeRoot, planPath(phase, p.id)),
        planHash: textDigest(p.text).slice(0, 12),
        summary,
        owns: [...p.owns, summaryOwns(g.cfg.adapter.ownership.owns_forms, summary)],
        files_deleted: p.filesDeleted,
        requirements: p.requirements,
        specs: [...new Set([...p.requirements.map((id) => reqs.map.get(id)?.spec).filter(Boolean), ...(Array.isArray(p.fm.specs) ? p.fm.specs.map(String) : [])])],
        verify: p.tasks.flatMap((t) => t.automated.map((o) => {
          const c = classify(o.command, g.cfg.adapter.verify_vocabulary);
          return { task: t.index, kind: c.kind, command: o.command, target: c.argument || null };
        })),
        tracer: isTracer(p),
        role: "executor",
        agent: g.cfg.adapter.agents.executor ?? "gsd-executor",
        model: role.model ?? null,
        effort: role.effort ?? null,
      };
    });
    // G083: a plan's <shared_changes> belong to its execution wave; gsd-execute applies them before that wave's gate.
    const shared = seg.plans.flatMap((p) => p.sharedChanges.map((text) => ({ source: p.id, text, paths: sharedChangePaths(text) })));
    const args = { wave: k, waveId, gsdPhase: phase.padded, planWave: seg.planWave, planRevision: revision, executionMode: mode, tasks, sharedChanges: shared };
    const file = path.join(dir, `${pre}w${k}.args.json`);
    writeJsonAtomic(file, args);
    out.push({ executionWave: k, planWave: seg.planWave, waveId, argsFile: rel(g.codeRoot, file), tasks: seg.plans.map((p) => p.id), tracer: seg.tracer, shared });
  });
  // G075: the new set is complete before the old one goes: surplus wave files of an earlier, longer handoff are removed
  // only now, and the manifest (written last) names the wave count and plan digests gsd-execute checks.
  if (fs.existsSync(dir)) for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith(pre)) continue;
    const m = own.exec(name.slice(pre.length));
    if (m && Number(m[1]) > out.length) fs.rmSync(path.join(dir, name));
  }
  writeJsonAtomic(path.join(dir, `${pre}manifest.json`), { planRevision: revision, waves: out.length, plans: segments.flatMap((s) => s.plans).map((p) => ({ id: p.id, planHash: textDigest(p.text).slice(0, 12) })) });
  const sharedChanges = out.flatMap((o) => o.shared.map(({ source, text, paths }) => ({ source, text, paths, executionWave: o.executionWave })));
  return done({ planRevision: revision, waves: out.map(({ shared, ...o }) => o), sharedChanges, warnings: w.warnings });
}

// The files a <shared_changes> block changes: the leading `path:` of each of its lines (`lib/main.dart: import x`).
export function sharedChangePaths(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const p = sharedLinePath(line);
    if (p) out.push(p);
  }
  return [...new Set(out)];
}
