// Kit feedback #62 and the retired planning keys (owner 2026-12-11: gsd-plan follows upstream plan-phase): an overlay that still
// sets a key the kit removed loads, the value has no effect, and ph doctor and kit.mjs update name it. kit.mjs update also lists
// the overlay keys the CHANGELOG names in entries newer than the installed version.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { RETIRED_KEYS, loadConfig, loadConfigLenient, retiredOverlayKeys } from "../../ship/.agents/harness/config.mjs";
import { connect } from "../../ship/.agents/harness/paseo-client/index.mjs";
import { runDoctor } from "../../ship/.agents/harness/runtime/doctor.mjs";
import { changedOverlayKeys } from "../../kit/install/overlay.mjs";
import { makeTempProject } from "../helpers/temp.mjs";
import { makeKit, makeProject, runKit } from "../install/helpers.mjs";
import { setup } from "../ph/setup.mjs";

const RETIRED_OVERLAY = { gsd: { skeleton_lanes: [{ lens: "fidelity" }], wiring: "auto", plan_flow: "streams", roles: { outline: { model: "pro" }, planner: { effort: "high" } } }, adapter: { agents: { architect: "arch" }, review_lenses: [{ name: "sk", text: "t", stage: "skeleton" }, { name: "pr", text: "t", stage: "plan_review" }] } };
const PLENTY = () => 64 * 2 ** 30;

async function doctor(s) {
  const { cfg, error } = loadConfigLenient(s.root);
  const out = [];
  let session;
  const ctx = {
    env: s.env, root: s.root, cfg, configError: error, clock: s.clock, out: (l) => out.push(l),
    paseo: () => (session ??= connect({ env: s.env, root: s.root, cfg, clock: s.clock, daemon: s.fake.daemon })),
  };
  const code = await runDoctor(ctx, { freemem: PLENTY, claudeVersionText: () => "2.1.300 (Claude Code)" });
  return { code, out };
}

test("retired planning keys: an overlay that sets them loads, without them, and the rest of the overlay applies", () => {
  const root = makeTempProject({ overlay: RETIRED_OVERLAY }).root;
  const cfg = loadConfig(root);
  for (const k of ["skeleton_lanes", "wiring", "plan_flow", "max_skeleton_passes", "checker_reallocate", "checker_recheck"]) assert.equal(Object.hasOwn(cfg.gsd, k), false, k);
  assert.equal(cfg.gsd.roles.outline, undefined);
  assert.equal(cfg.gsd.roles.planner.effort, "high");
  assert.equal(cfg.adapter.agents.architect, undefined);
  assert.deepEqual(cfg.adapter.review_lenses.map((l) => l.name), ["pr"]);
  assert.deepEqual(retiredOverlayKeys(root), ["gsd.skeleton_lanes", "gsd.wiring", "gsd.plan_flow", "gsd.roles.outline", "adapter.agents.architect", "adapter.review_lenses[stage skeleton]"]);
  assert.ok(RETIRED_KEYS.every((k) => /^(gsd|adapter)\./.test(k)));
  assert.deepEqual(retiredOverlayKeys(makeTempProject({ overlay: {} }).root), []);
});

test("retired planning keys: ph doctor warns about each one and the exit code is unaffected", async () => {
  const s = setup({ overlay: RETIRED_OVERLAY });
  const r = await doctor(s);
  for (const k of ["gsd.skeleton_lanes", "gsd.wiring", "adapter.agents.architect"]) assert.ok(r.out.some((l) => l.startsWith(`warning overlay key ${k} in .agents/harness.config.json is retired`)), r.out.join("\n"));
  const clean = await doctor(setup());
  assert.equal(clean.out.some((l) => /is retired/.test(l)), false);
  assert.equal(r.code, clean.code);
});

test("retired planning keys: kit update names them as warnings and exits 0", async () => {
  const kit = makeKit();
  const p = makeProject({ ".agents/harness.config.json": `${JSON.stringify({ gsd: { skeleton_lanes: [{ lens: "fidelity" }] } })}\n` });
  await runKit(["install", p.root], { kit });
  const u = await runKit(["update", p.root], { kit });
  assert.equal(u.code, 0, u.out.join("\n"));
  assert.ok(u.out.some((l) => l.startsWith("warning overlay key gsd.skeleton_lanes: retired by the kit")), u.out.join("\n"));
  assert.equal(u.out.some((l) => l.startsWith("problem")), false);
});

test("F62 changedOverlayKeys lists overlay keys named in sections newer than the installed version", () => {
  const changelog = [
    "# Changelog", "", "## [Unreleased]", "", "- Review: `gsd.plan_review` now runs the source-grounding lens.", "",
    "## [0.0.1] - 2026-10-20", "", "- Roles: `gsd.roles.fixer.effort` is set here.", "",
  ].join("\n");
  const overlay = { gsd: { plan_review: true, roles: { fixer: { model: "pro" } } } };
  assert.deepEqual(changedOverlayKeys(changelog, "0.0.1", overlay), [{ key: "gsd.plan_review", sections: ["Unreleased"] }]);
  assert.deepEqual(changedOverlayKeys(changelog, "0.0.0", overlay), [{ key: "gsd.plan_review", sections: ["Unreleased"] }]);
  assert.deepEqual(changedOverlayKeys(changelog, "0.0.1", {}), []);
});

test("F62 kit update names the overlay keys the kit CHANGELOG changed since the installed version", async () => {
  const kit = makeKit({ version: "0.0.1" });
  fs.writeFileSync(path.join(kit.dir, "CHANGELOG.md"), "## [Unreleased]\n\n- `gsd.plan_review` runs the source-grounding lens.\n\n## [0.0.1] - 2026-10-20\n\n- `gsd.roles` set.\n");
  const p = makeProject({ ".agents/harness.config.json": `${JSON.stringify({ gsd: { plan_review: true, roles: {} } })}\n` });
  await runKit(["install", p.root], { kit });
  const u = await runKit(["update", p.root], { kit });
  const notes = u.out.filter((l) => l.startsWith("warning overlay key"));
  assert.equal(notes.length, 1, u.out.join("\n"));
  assert.match(notes[0], /^warning overlay key gsd\.plan_review: the CHANGELOG names it in \[Unreleased\] \(since 0\.0\.1\)/);
});
