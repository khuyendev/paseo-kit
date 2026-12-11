# Changelog

Every change to shipped prompt text (the AGENTS.md block, skill texts, agent definitions and overlays, workflow lenses
and overlays, watchdog steering texts) lands with an entry here that names the owner's approval and date, the decision
and the measured check (HARN-15). `node kit/release-check.mjs [<range>]` checks this file against `kit.json`.

## [Unreleased]

- ai-orchestrator follows the agent playbook (owner 2026-12-11: "Sửa"). Added: DoD items checkable by a command where
  possible; parallel work only on independent scopes (no two agents write one file), each agent with its paths, boundary
  and stop condition, and one join step; one fixed reply shape (status, changed files and lines, commands and results,
  uncertainties; checked JSON through a workflow `schema`); command checks before review, and a reviewer that is a fresh
  read-only agent given the DoD, diff and evidence, not the first agent's conclusion; fix loops capped at 3 rounds per
  problem and stopped when a failure repeats twice (GSD workflows keep their own limits), `--budget` on workflows, no
  weakening of checks; irreversible actions (push, deploy, publish, data deletion, history rewrite, machine config) only by
  the main session after the owner confirms. Prompts changed: ai-orchestrator SKILL.md (3.7 KB -> 5.8 KB). Checks:
  HARN-17, full suite.
- The harness-files session lock (owner 2026-12-11: "Ok sửa lần lượt toàn bộ"; the CI workflow was left out of the push,
  owner: the GitHub token has no `workflow` scope). The FTOL-15 flake was a real race: a waiter that judged the session lock stale moved it aside even when a live holder had just re-created
  it, a third process then created a new lock, and two file operations held the session at once (two equal fix IDs);
  Windows also failed the lock open with EPERM while a holder deleted it. The lock is now created whole (pid and token in a
  temp file hard-linked to the lock name), a stale lock is removed only by one reaper at a time under `<lock>.reap` after
  reading it again, a holder removes only its own token, and EPERM/EACCES/EBUSY wait like EEXIST. Checks:
  tests/fb15/session-lock.test.mjs (12 processes x 15 locked increments from a dead holder's lock: fails 3/3 on the old
  lock, passes 3/3 on the new), FTOL-15 48 runs at 16 in parallel without a failure (old: 3 of 32 failed), full suite.
- Leaner kit skills (owner 2026-12-11: "giữ mục 4"; the playbook rule "load only relevant context"). Detail sections move
  verbatim into each skill's `references/`, loaded when a stop or result needs them; SKILL.md keeps a summary that names
  every answer verb: gsd-execute 35 KB -> 11 KB (`references/run-details.md`), ph 28 KB -> 22 KB (`references/reports.md`:
  run-stats, evolve-stats, review-stats, hand-edit log; `references/run-log.md`: log lines and the watchdog table, with
  the main limits kept in SKILL.md), gsd-plan 18 KB -> 16 KB (`references/plan-review.md`). The harness skill is not cut:
  it is the carried upstream method text (HARN-01). ph SKILL.md also says why a session agent is archived at run end
  (post-mortem; a later run starts a fresh agent and never adopts an archived one, audit M-3). An existing project keeps
  its own gsd-execute project section until harness-evolve changes it; new installs get the summary. Prompts changed:
  gsd-execute, ph and gsd-plan SKILL.md and their new references. Checks: G044, G159, G208, PHCL-04 read SKILL.md with
  its references (`tests/helpers/skills.mjs`), full suite.
- The served model version is recorded (owner 2026-12-11: "Ok sửa lần lượt toàn bộ"; with latest-version aliases a run no
  longer said which version answered). Claude Code writes the gateway's answer model (`claude-opus-5-5` behind
  `claude-opus[1m]`) on every assistant line of the agent's transcript; the new `paseo-client/served.mjs` reads it through
  the agent's `persistence.sessionId`, its cwd and its provider's `CLAUDE_CONFIG_DIR`. Workflow calls journal
  `servedModel` and are priced as that version when `.agents/model-prices.json` has it (else as the alias), the run
  ledger counts `served` per group, and `ph result --json` adds `servedModel`. Best effort: no transcript, no field.
  Prompts changed: ph SKILL.md (result row). Checks: tests/fb15/served-model.test.mjs (5 tests), PHCL-13, full suite.
- Audit safety fixes (owner 2026-12-11: "Ok sửa lần lượt toàn bộ"). H-5: `ph archive --run`, `ph workflow stop` and the
  self-repair guard judge a run's runner by its pid AND its process start time (`runnerAlive`), so a pid Windows handed
  to a later process is never killed, never sent a stop and never locks the composition files. H-8: `ph workflow
  --resume <id>` refuses while that run's runner is still live (it would archive the source's in-flight agents) and names
  watch-run, workflow stop and archive --run. H-6: the file lock behind `ph gsd commit` and STATE writes waits on a
  Windows EPERM/EACCES/EBUSY (lock being deleted) as on EEXIST. H-7: a fanout block or agent named `.`, `..` or only dots
  is refused, and the scratch cleanup removes only `_workspace/_scratch/<name>` or a run's `tmp`, never `_workspace`.
  Checks: tests/fb15/audit-safety.test.mjs (6 tests), full suite.
- gsd-plan follows upstream GSD plan-phase; the kit's own planning mechanics are removed (owner 2026-12-11: "bỏ các cơ
  chế lập plan riêng của kit so với upstream luôn"; standing policy: kit flows follow gsd-core, kit-only locks and
  replans are defects). The run is now upstream's spine at the vendored pin: preconditions, research decision (5.1:
  an approved report is used; `gsd.research: false` skips research without asking), validation strategy (5.5), ONE
  `gsd-planner` session that writes every `<NN>-<MM>-PLAN.md` of the phase (8; chunked mode is not ported), a fresh
  read-only plan checker per check with the three probes counted (10), the revision loop of the same planner session
  (12: BLOCKER and WARNING count, INFO is advisory, at most `maxCheckIterations` checks, a count that does not fall
  stalls, REVISION_CONFLICT stops for `ph gsd decide`), requirements and decision coverage (13, 13a), STATE (13b), the
  ROADMAP wave annotation (13c) and the handoff gsd-execute reads. Plans on disk follow upstream 6: plans the flow
  recorded are kept, otherwise the run stops at `Plan` and the owner picks `existing: "revise"` (add or revise),
  `existing: "keep"` or `replan: true`. Gap mode is upstream `--gaps`: gap plans may depend on each other and span
  waves, and there is no cap of one gap wave (gsd-plan's gap attempt record and gsd-execute's gap-wave cap are gone).
  Removed: the outline stage (`PLAN-OUTLINE.md`, its manifest, `ph gsd outline.parse|outline.check`, `owns.add`,
  `owns.handover`, inherited-test checks, `ph gsd decide --outline`; `decide` needs no scope and `--plans` only names
  the plans a decision concerns), per-plan planners and their waves, the staged/streams `plan_flow`, cross-plan
  replans (`plan_changes`, `replanPlans`, re-plan marks and drain), reallocation and the incremental recheck, the
  per-plan threat-id ranges (upstream's phase-wide threat-ID rule stays in the planner prompt), the skeleton review
  (`gsd-skeleton-reviewer`, the fidelity and integration lenses, review lenses of stage `skeleton`), the wiring stage
  (architect), the blocking map-drift stop in gsd-plan (5.65 advice only; gsd-research keeps its stop), gsd-plan's
  phase lease, `plan-progress.json` and its flow verbs (`plan-run`, `plan-mark`, `plan-end`, `plan-outline`,
  `plan-checker`, `plan-realloc`, `plan-recheck`, `plan-replan*`, `plan-changes`, `plan-state`, `plan-skeleton`,
  `plan-linked`, `plan-realloc-diff`, `plan-replan-keep`, `plan-streams-end`, `plan-checker-reply`,
  `plan-dependents`) and the F40 rule that a forceProceed run cannot accept plans it wrote. New flow verbs `plan-round`
  and `plan-force`. Revisions keys are `research`, `plans`, `checked`, `handoff` (`inputs`, `freeze`, `skeleton`,
  `plan:<id>`, `checkedbody` are gone). Retired config keys (an overlay that still sets one loads, the value has no
  effect, `ph doctor` and `kit.mjs update` warn): `gsd.skeleton_lanes`, `gsd.max_skeleton_passes`, `gsd.wiring`,
  `gsd.plan_flow`, `gsd.checker_reallocate`, `gsd.checker_recheck`, the roles `outline`, `skeleton_lane`, `architect`.
  The Plan review stop no longer tells the owner to edit CONTEXT. Prompts changed: workflow prompt templates
  plan-context, plan-write, plan-gaps, plan-revise, plan-revision, plan-checker, plan-fix, plan-return, plan-specless;
  removed plan-architect, plan-outline, plan-outline-fix, plan-realloc, plan-skeleton-lane, plan-skeleton-resolve,
  plan-write-wiring, plan-depcheck, plan-join-resolve, lenses/fidelity, lenses/integration, agent gsd-skeleton-reviewer;
  gsd-planner overlay and generated role description; skills gsd-plan, gsd-execute, gsd-verify, ph and harness
  references/kit-adapter; the gsd-verify verifier read line (no WIRING). Checked: full suite, `ph gsd upstream.check` 0 problems, release check ok.
- Providers, prices, WebSearch and the AGENTS.md block (owner 2026-12-11: "providers thì sửa đi, bảng giá thì do là nó
  là model lastest nên cứ lấy giá model lastest version"; "bật lại websearch"; reporting block: "Bỏ phần Reporting").
  `paseo/providers.json` ships only the gateway's latest-version aliases (`claude-opus[1m]`, `claude-sonnet[1m]`,
  `claude-haiku`, `claude-fable[1m]`, `gpt-sol[1m]`, `gpt-astra[1m]`, `gpt-terra[1m]`, `gpt-lunna[1m]`,
  `gemini-neon[1m]`, `gemini-carbon[1m]`, `gemini-hydrogen[1m]`), the `ANTHROPIC_DEFAULT_*_MODEL` env of both
  providers points at the Claude aliases, and title generation uses `circle/claude-haiku`; apply still never removes a
  model a machine already has. `model-prices.json` gains `aliases` (alias -> the priced entry of its latest version:
  claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5, claude-fable-5-2, gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra,
  gpt-6-luna, gemini-4-neon/carbon/hydrogen) and the new entries' list prices from the official pages (checked
  2026-12-11); `ph result`, run-stats and evolve-stats price alias runs. Workers may use WebSearch again: it is no longer
  in `agent_provider_disallowed_tools` (the researcher and debugger roles rely on it). The AGENTS.md block drops its
  Reporting section (Blocked on me / Changed / Found headings and the `[UNVERIFIED]` rule); fix-the-product,
  clean-up-only-yours and the planning-state rule stay. Prompts changed: AGENTS.md block, harness kit-adapter reference
  (trigger-test model `circle/claude-haiku`). Checked: tests/machine, tests/ph, tests/install, tests/foundation.
- The kit ships no Paseo plugin (owner 2026-12-11: "plugin thì bỏ đi, tao k dùng", all three). `plugins/office`,
  `plugins/planning-panel`, their smoke scripts and tests (`tests/ui/`, G165, G178, G195, G197-G199) and the habblaud
  port notice are removed; `machine apply` drops `--enable-paseo-plugins` (now a usage error) and its `npm ci` step,
  `machine check` prints no plugin lines, and neither touches `pluginsEnabled` or `plugins` in the Paseo config.
  Checked: tests/machine, tests/install.
- Upstream GSD bumped to open-gsd/gsd-core `next` 3903aa18 (2026-12-11; was 274f8cae, 702 upstream commits) (owner
  2026-12-11: "Trước hết nữa là update gsd đi đã"). `ph gsd upstream.bump` re-vendored the snapshot (8 new reference and
  step files) and regenerated every role and method text; one cut (gsd-code-fixer `worktree_rules`) was re-anchored to the
  new upstream line, the template detag now also covers `@{placeholder}` loads (the planner's PLAN template), and seven new
  upstream verbs are mapped as not ported (`config-path`, `milestone`, `planning.inspect`, `project-context`,
  `skill-manifest`, `state.session-resume`, `state.sessions`). Prompts changed: every generated role under
  `.agents/agents/gsd-*.md` and every generated method text (upstream text only). Checked: `ph gsd upstream.check` 0
  problems, 39 warnings (deep references, as before); `kit/release-check.mjs` ok; full suite.
- Archived agent retention (owner 2026-11-03: "ok theo đề xuất đi"). Paseo keeps archived agent records forever and
  reads every record at startup; in WildEraV6, 40,114 records (198 not archived) made Paseo 0.14.0 drop 16,227 of them
  with EMFILE, so workspaces opened empty after a restart (getpaseo/paseo#8629). ph now deletes an agent whose reply it
  journaled or collected instead of archiving it: a one-shot workflow call that returned and a collected fanout block. A
  failed call's agent is still archived, and so is every session agent at run end, since a later run may adopt it
  (FLOW-48). Workflow and fanout starts and `ph archive` delete the agents ph started (label `harness.name`) that have
  been archived longer than the new `archived_agent_retention_days` (default 3, 0 keeps them); a failed prune is a
  `log warning:` line and the command goes on. The prune touches only the running project's agents (audit H-3, owner
  2026-12-11: "Cất retention, merge, sửa H-3"): ph labels every agent `harness.root` = the project root, and an agent
  without that label counts only when its cwd is inside the root, so one project never deletes another's archived
  agents or overrides its retention. Prompts changed: ph SKILL.md, harness SKILL.md and its references orchestrator-template,
  paseo-runtime, skill-testing-guide, skill-writing-guide, team-examples (collected and returned agents are deleted, not
  archived). Checks:
  tests/foundation/agent-retention.test.mjs (8 tests, one with another project's agents); W45, GW, FLOW-13, FLOW-25, FLOW-28, PHCL-10 and PHCL-24 now
  expect a returned one-shot or collected agent to be deleted; CONF-11 and CONF-14 list the new key; the fake daemon
  gains deleteAgent and fetchAgentHistory, and its finish() skips an agent deleted before the scheduled steps run.

- Kit feedback 128-130 and WildEraV6 17, 18, 21 (owner 2026-10-25: "Có feedback, check và fix tiếp"; four Grok 4.7
  agents, notes kit-bughunt/fb14/design/<ID>.md; checks in kit-bughunt/fb14/VERIFY.md). Worktree agents (128): the Paseo
  daemon places a child agent in its caller's workspace and cwd and drops the requested cwd, so a worktree agent's relative
  paths and shell start in the main checkout; the agent now carries `PASEO_HARNESS_WORKTREE`, the harness-files tools resolve
  a relative path against it and refuse a write outside it (`refusing write outside the worktree ...`; the io guard hook
  says the same for native Write/Edit/MultiEdit/NotebookEdit), the runner logs `main checkout changed while <label> ran`
  (journal `mainCheckout`, no revert) and once per session `daemon placed agent in X, not Y`. Detached permissions (129):
  TMPDIR/TMP/TEMP point to `<runDir>/tmp` (removed when the run ends done) or `_workspace/_scratch/<name>` for spawn and
  fanout; a tool permission request is denied with a message and the turn goes on, up to 3 per turn, then the old stop.
  gsd-quick (W17) runs the execute gate after its executor (build, the plan's automated obligations, the suite, fix rounds
  up to `gsd.max_verify_rounds`) and commits the code it changed before the docs commit; a red gate is needs-owner naming
  the failures and the uncommitted files, never done; the result carries the evidence and the commit. RED evidence (W18):
  new `ph gsd red-check <phase> [--plans] [--reconcile]` runs the test files the phase added on the execute baseline in a
  scratch worktree and writes `<phase>/evidence/red-check.json`; gsd-verify runs it for a tdd plan or a fail-on-old
  decision and gives the verifier the receipt (a test green on the old code is a gap for a tdd plan; no old-product human
  item). Re-plan marks (W21): `plan_changes` marks only a plan of the planner's own wave whose owns hold the path; for an
  earlier-wave plan the planner changes its own plan, a later-wave entry is a note its planner reads. The graph schedule
  (130, owner: "Ko làm chế độ mới nhưng quan trọng agent main nó biết có chế độ đó ko", "Nó nằm ở skill orchestration chứ
  nhỉ"): no new execute mode; ai-orchestrator says to read a stage's skill before replacing the stage with a script of its
  own, and the gsd-execute kit block names the two schedules. W19, W20 (a), W21 (a) and W22 were already answered by the
  upstream alignment; W21 (b, c) are not upstream and were not added. Prompts changed: ph, gsd-quick, gsd-verify, gsd-plan,
  gsd-execute and ai-orchestrator SKILL.md, gsd-verifier overlay, plan-return, plan-write, the hook and tool refusal texts.
  Checked: full suite (see the commit), tests/fb14.
- gsd-plan reviews as upstream GSD does: the plan checker (owner 2026-10-25: "Uh tắt mặc định đi. Contract gate tính ra đâu
  cần, bỏ"). The skeleton review of the outline and the wiring stage are kit additions upstream does not have; they are off
  by default: `gsd.skeleton_lanes` defaults to `[]` (no skeleton review: the outline is frozen as its check passed it, no
  OUTLINE-REVIEW.md; a list of lanes turns it on, an empty `skeletonLanes` argument is valid) and the new `gsd.wiring`
  (`auto|always|never`) to `never`. Plan review and the streams flow were already off by default. The contract gate is
  removed: `gsd.contract_check`, `adapter.catalogs`, the verbs `verify contracts`, `contracts show`, `contracts change`,
  the flow verbs `plan-contracts`, `plan-contract-route`, `plan-contract-drift`, the CONTRACT_CHANGE marker and
  `contract_changes`, the outline drift check, the revisers' contract block, the wave gate's `contract-<plan>` step and the
  prompt templates plan-write-contract, plan-contract-context and plan-outline-contracts; `harness/gsd/contracts.mjs`
  becomes `manifest.mjs` (manifest reading and the freeze hash, which still ignores the signatures old manifests carry).
  Projects that set `skeleton_lanes` in their own config keep their lanes. Prompts changed: plan-write, plan-outline,
  plan-revision, plan-revise, gsd-plan SKILL.md, harness references/kit-adapter.md. Checked: full suite (see the commit),
  tests/align/upstream-plan.test.mjs.
- gsd-plan follows upstream GSD on plan reuse and file ownership (owner 2026-10-25: "Sao ko follow theo gsd gốc ? Chỗ nào
  sai với gsd gốc thì chỉnh lại đi"). The owns lock and the replan of every plan were kit additions carried over from the
  WildEra port (GSP-53, HIS-47), not upstream: upstream chunked planning keeps a written plan on a rerun and lets the planner
  set its own `files_modified`, disjoint only within a wave. Now a `plan:<id>` key holds the plan's own outline row, manifest
  entry (freeze form) and WIRING lines, the decisions naming it and its file (no freeze, CONTEXT, research, ROADMAP or
  planner role), so a skeleton reviewed again, an outline decision, another plan's row or a planner model change plans no
  plan again by itself; a revised outline plans again only the rows it changed, `replan` still plans all; a record of the
  previous form holds while its plan, decisions, outline and manifest are as recorded (`legacy`, recorded again). An outline
  on disk is revised, not rewritten (rows the change does not touch stay as they are), and an outline its writer confirms
  unchanged (`OUTLINE COMPLETE`) stands. A planner adds every path its tasks change to its own owns unless another plan of
  its wave owns it (that change goes to that plan through `plan_changes`); its prompt lists the paths the other plans of the
  wave own; SOURCE AUDIT keeps its upstream meaning and ownership is never an owner stop (the `plan-wave-stops` verb and
  `owns_changes` are gone); a contract addition may name a file the plan's own owns cover; `ph gsd owns add` refuses only a
  path a same-wave plan owns; the skeleton integration lens no longer asks the outline's owns to cover every file (a file
  they do not list is no defect). Prompts changed: plan-write, plan-return, plan-checker, plan-outline, lenses/integration,
  gsd-plan SKILL.md.
  Checked: full suite (see the commit), tests/align/upstream-plan.test.mjs on the real verbs.
- Kit feedback 127 and WildEraV6 13-16 (owner 2026-10-25: "Có feedback tiếp"; three Grok 4.7 agents, notes
  kit-bughunt/fb13/design/<ID>.md). Stalled agents (127): new `agent_silent_s` (default 300, 0 = off): an agent with no
  stream event for that long is reported as a stall, naming an open tool call and how long it has been open; new
  `ph watch-agents` (foreground, for Monitor; one line per stall or recovery, offers `ph stop` / resend and never acts;
  `--until-idle`, `--run`, `--label`, `--caller`); `ph fanout --collect` prints the same lines while it waits and the
  spawn / fanout hints name watch-agents. Workflow steering (FLOW-29..38) is unchanged. Concurrent runs and gap waves
  (W13, W14): a HEAD move during an executor is the executor's only when a new commit touches files its plan owns (or
  its worktree branch moved); a foreign commit that touches no file of the wave is logged and the baseline head moves
  on, one that does halts naming the commit; the gate's inputs-stable check ignores commits outside its inputs; a gap
  wave counts as executed only once it reached its gate or committed, so a halted gap wave is continued by a rerun.
  Planning answers (W15, W16): `ph gsd contracts change` accepts an addition (`old` empty) for a symbol the manifest does
  not produce yet, inside the plan's owns, and replans only the producer and its consumers; new `ph gsd owns add` and
  `ph gsd owns handover` edit manifest owns (logged as owner answers) and replan only the affected plans; the
  ownership-only SOURCE AUDITs of one planner wave stop the run once, together.
- Kit feedback 118-126 and WildEraV6 8-12 (owner 2026-10-25: "Check feedback r làm tiếp"; six Grok 4.7 agents, notes
  kit-bughunt/fb12/design/<ID>.md). Gate attribution (119, 124, W10): failing files come from error lines (warnings
  unless the argv makes them non-fatal) and failed tests, never from analyzer infos; `loading X` / failed-to-load test
  files are not failing tests, and when the build step has errors in files this wave owns they go to those owners with
  the analyzer excerpt; owned failures get their fix round before the unowned-test grant stop, whose answer is now a
  grant to a plan of this wave (`ph gsd grant --plan` accepts any plan of the phase); `likely broken by` names the line
  it matched; MSVC `file(line,col): error Cnnnn`, clang/gcc `file:line:col: error:` and `error LNK` with absolute Windows
  paths map to repo files and owners; an unresolved integration fixer stops a round only when no placed failure still
  has a fixer. Executors (122): optional `adapter.commands.check_files` (a static check of the executor's changed owned
  files, `{files}`) in the executor brief; optional `gsd.executor_verifies_itself` (default false) lets executors run
  their new test files through `ph gsd test-run`; first-gate failures are counted as `compile` / `behaviour`.
  Obligations (125, W12): a wave gate also runs earlier plans' obligations whose files its diff touches, cheapest first
  up to `gsd.wave_regression_cap` (default 3), and puts a failure on the plan of this wave that touched them; optional
  `adapter.metrics` records numbers from obligation output; optional `adapter.test_report` ({path, format junit|json})
  lets a pure test-filter obligation take its verdict from the suite's report instead of starting the runner again (a
  missing, failed or skipped test still fails). Hand edits and halts (123, W9): a recorded hand edit to a file of an
  already committed plan is committed as `fix(<id>): hand edit HE-n` before the wave; the unowned stop names the record
  and the adopt command; new `ph gsd hand-edit.attach <phase> <HE-n|file> --plan <id>`; a halt cleared without
  --resume re-runs the executor when the plan's SUMMARY is the halted attempt. Review and map (120, 121): review scope
  drops files matching `adapter.ownership.regenerated` (entries may be {glob, source}) or optional `adapter.generated`
  and the reviewer is told to review the source and generator; the watchdog names generated rereads; map drift is an
  advisory in the result and final line, and gsd-plan / gsd-research stop at Preconditions past `gsd.map_drift_block`
  (default 10 x drift_threshold; 0 = warn only; answer remap or `staleMapReason`). Runtime (118, 126, W8, W11): `ph runs`
  shows dead runners as `dead`, `--live`, doctor names `ph runs --prune`; `ph worktrees --prune --committed-phase <N>`
  archives each delta, unlinks junctions and symlinks, removes the worktrees; unregistered dirs are `orphan`; harness
  agent providers get `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` (workers no longer load the main session's memory); optional
  `adapter.commands.test_file_args` maps test files to the runner's arguments for `ph gsd test-run` and named-file gate
  runs, checked once by `ph harness lint`.
- Role text A + B, kit feedback 117 follow-up (owner 2026-10-24: keep the role text as upstream GSD and skills as
  upstream; "Ok làm A thôi. Giữ đúng stream. Làm B cũng dc, theo config project"; graphify "bỏ cho gọn"; one Grok 4.7
  agent, note kit-bughunt/fb11/design/RAB.md). Measured on the 2026-10-24 transcripts: the planner ran
  load_graph_context (graphify / gsd-tools, not in the kit) in 32 of 59 runs and opened the PLAN template's
  `@execute-plan.md` and `@summary.md` (50 KB) in 29 of 59. A: `ph gsd upstream.build` drops the steps that need an
  upstream tool the kit does not ship (planner load_graph_context, history_digest, inject_global_learnings,
  validate_plan; phase-researcher graph step, research_plan_seam, commit_research; project-researcher
  research_plan_seam; plan-checker, verifier and code-reviewer gsd-tools launchers); graphify is always dropped. Inside
  the planner's PLAN.md template `@path` lines become backticked paths, so the plan still names them and the planner no
  longer opens them. B: optional `gsd.tdd_mode` / `gsd.mvp_mode` (absent = false, the kit runs neither) keep the TDD and
  MVP sections; off, the build drops them; `gsd.validation_strategy: false` also drops the Nyquist sections. Generated
  roles carry a config stamp and `upstream.check` / `ph doctor` report roles built for another config (rebuild with
  `ph gsd upstream build`). Prompt sizes: planner 59.3 -> 55.2 KB, verifier 51.9 -> 49.4, phase-researcher 40.1 -> 37.3,
  code-reviewer 24.7 -> 22.2, debugger 41.5 -> 39.9, executor 31.3 -> 30.2; everything else stays upstream text.
- Kit feedback 110-117 and WildEraV6 4-7 (owner 2026-10-24: "Tiếp tục lấy feedback đi, có vụ prompt truyền vào vớ vẩn
  đấy", then "agent nạp đúng thứ cần thiết để làm việc thôi"; six Grok 4.7 agents, notes kit-bughunt/fb10/design/<ID>.md,
  verification kit-bughunt/fb10/VERIFY.md). Role prompts (117, WildEraV6 7): the inventory declares per role the
  upstream sections the kit overlay or runtime replaces (commit protocol, final commit, STATE/ROADMAP updates, worktree
  metadata, checkpoint/continuation return formats, project-state loading, agent-skills bootstrap, doc lookup) and
  `ph gsd upstream.build` drops them, leaving one `<!-- kit: <id> replaced by the kit overlay -->` line; every other
  line stays upstream text and `upstream.check` proves it (D-111). executor-rules.md no longer repeats the role's
  sections (12.3 KB -> 0.3 KB) and the executor runtime block no longer restates overlay rules. Sizes: gsd-executor
  47.8 -> 28.5 KB, gsd-code-fixer 43.4 -> 17.6 KB, debugger 47.7 -> 38.8 KB, phase-researcher 46.6 -> 38.5 KB.
  Optional `adapter.doc_tools` keeps documentation_lookup; `ph gsd upstream size` (printed by `ph doctor`) shows each
  role's size and dropped bytes; the run log names each agent's first-prompt size. WildEraV6 6: the code-review, fixer
  and finding-verifier prompts name the stack skill. WildEraV6 4: the workflow config load keeps the whole JSON
  (tailChars). WildEraV6 5: a one-shot call's reply is journaled before its agent is archived; per-agent memory note
  700 MB and `ph doctor` suggests max_live_subagents (an MCP filter per role is not possible in the current runtime).
  110: a gap-closure wave commits as `fix(<N>-gap<k>): phase <N> gap wave <k>` and its record lists `gaps`. 111: `ph gsd
  evidence refresh <N>` reruns the phase's batch gate on HEAD; gsd-verify stops needs-owner with that verb when every
  evidence file is stale. 112: a step whose output holds a runtime crash signature (out of memory, DumpStackTrace, ...;
  optional `adapter.crash_signatures`) is `crashed`, not a hang, blocks no other step and stops with `rerun`; steps
  record free memory and commit; `ph doctor` notes low commit. 113: `hand-edit.record --amend` keeps a `history`; the
  usage names the 300-character limit. 114: contract drift ignores spans qualified by another type or naming another
  produced symbol, and names it. 115: plans marked for re-planning after their planner ran are re-planned before the
  checker (bounded), the checker does not start with an open mark, and each plan gets a threat-ID range T-NN-MMxx.
  116: the gate's signature note accepts equivalent declarations (body, parameter names, `this.`/`super.` field
  formals, multi-name fields).
- Kit feedback 102 F4, 103, 105-109 and WildEraV6 1-3 (owner 2026-10-24: "Lấy feedback từ wilderav6 và paseo kit về
  kiểm tra rồi fix", then "Bỏ opus dùng grok đi": six Grok 4.7 agents, notes kit-bughunt/fb9/design/<ID>.md, verification
  kit-bughunt/fb9/VERIFY.md). 104 was already fixed by 91. Fix rounds (102 F4, 108): the gate log's failing files include
  a Flutter `[E]` block's test path, bare paths and `path line:col` stack lines, and every next round dispatches the
  owner of each; a request a fixer routes to a same-wave plan dispatches that plan's fixer in the same round (once);
  identical requests from several fixers merge (`requesters`); a failing test file no wave plan owns, whose breaking
  change a shared change or owner answer of the phase names, stops at Gate before the fix rounds with `ph gsd grant`
  (`unownedTests`). Fixer test runs (109, 107 F1/F3): new verb `ph gsd test-run <files>` (module gsd/test-run.mjs) runs
  owned failing files one at a time under a project test lock (adapter.mutex, else one per git common dir), with the
  per-test timeout arg, kills the runner tree at a whole-file bound and writes the full log to a file; the fixer
  prompts use it and read failures from that file; the run allowance is `max(gsd.fixer attempts, failing files + 2)`;
  an unverified last edit goes to the next gate instead of an owner decision (an explicit owner ask still stops); new
  optional `adapter.commands.test_file_timeout_s` (absent = test_timeout_s). Shared changes (105, 107 F2): a
  `<shared_changes>` block reading None/n/a (prose after it) is no change, and `check owns` flags a pathless entry
  (`shared-path`); `ph gsd shared clear` without `--path` clears only fileless entries and refuses while a wave entry
  with a file is unapplied; a fixer request for a build output or a check rerun is a gate kit note, not a shared
  change. Transfers (106): a status-modified file with an empty `--ignore-cr-at-eol` diff is unchanged (dropped and
  reported); a fix-round transfer refusal records the fixer worktree with `finished: true` so `halt clear --resume`
  takes it; the adapter writer seeds Flutter's plugin registrants in `adapter.ownership.regenerated` (never over a
  project value). Checks (103): an adapter command that keeps its old argv and only adds strictness flags (timeout,
  fail-fast, reporter/output, verbosity; optional `adapter.commands.non_weakening_flags`) is a note, not a weakening
  (the baseline also stores `gateConfigBody`); a manifest signature on a JSON catalog (or `adapter.catalogs` globs) is
  checked by key path. WildEraV6: `ph fanout --collect` re-reads the running count under the cap lock at each
  admission and waits (polling, up to wait_timeout_s) for a freed slot instead of fixing the pool size at start; a C++
  /UE check-weakening stack (UE Test* macros, AddExpectedError, UTEST_*, gtest, Catch2; narrowed automation-test flags
  and a wider TestNearlyEqual tolerance are weakenings); a name clash names the agent ids and `ph result` / `ph
  archive`. No behaviour switch: each old behaviour was the bug.
- Kit feedback 102 (owner 2026-10-24: "Check feed back"; one Opus agent, note kit-bughunt/fb8/design/W102.md): hung
  tests and gate fixers. A gate step that times out names its hung test files (from its argv, else its last output
  line naming one); later steps of the same gate run that would run them are failed `blocked by hang` without running,
  and the result lists `hung`; the failure goes to the owner of the hung file. Optional
  `adapter.commands.test_case_timeout_s` with `test_case_timeout_arg` (argv template, `{s}` = seconds; e.g. flutter/dart
  `["--timeout","{s}s"]`, jest/vitest `["--testTimeout={s}000"]`, pytest `["--timeout={s}"]`, go `["-timeout","{s}s"]`)
  is added to every test command the gate and the fixers run, so a hang fails one test in seconds; new flow verb
  `test-command`. With `gsd.fixer_verifies_itself` (default true) a gate fixer and the integration fixer may run the
  failing test files they own with that timeout (bounded like the review fixer); off keeps the old "do not run tests".
  Prompt text: executor-fix and integration-fix templates. Measured check: tests/fb8/, full offline suite 2438: 2425
  pass, 0 fail, 13 skipped; not run on a live phase.

- Kit step library for execute (thin composition stage 3, part S1; owner 2026-10-24 "Ok tách"; design
  kit-bughunt/thin/STAGE3.md, one Opus agent). The steps the waves, graph and batch schedules share moved verbatim into
  `harness/workflow/steps.mjs`, which the engine binds per run as the global `executeSteps(...)`: preconditions, dispatch
  and integration, the wave step, shared changes, gate and fix rounds, smoke and stray stops, code review with finding
  verification, fixer and resolution check, the commit transaction, tracking, pause and phase gate. The composition
  passes every policy as a value (no step reads a composition policy key) and gets every stop back with its answer; it
  keeps the argument and policy reads, the order of the preconditions, the graph schedule, the wave loop and the batch
  tail. gsd-execute.js 1461 -> 441 lines (budget test at 441). Parity over all 875 fake-host runs: agent calls, shell
  calls and their order, logs and results identical; a run started by the previous script resumes under the new one.
  Measured check: tests/thin/TS1*, full offline suite 2431: 2417 pass, 1 known load flake (F02, passes alone), 13
  skipped; not run on a live phase.

- Kit feedback 89-101 from the first live runs on the reworked kit (owner 2026-10-24: "Có feedback, làm đi"; one Opus
  agent per area, notes in kit-bughunt/fb7/design/). Execute: `state-plan` stores an absolute worktree path inside the
  project root-relative, so `halt clear --resume` works (91), and a halt of an older kit finds its worktree from the
  journal or the worktree list (90); a refused state write is a result warning; `ph gsd commit adopt <N> <sha>
  --reason` records an owner commit so the resume gate accepts it, and the head-moved problem names the files no
  trailer plan owns (94); a wave's shared changes are made before its executors start, already-satisfied ones are
  marked applied without a fixer (95); checker issues accepted by forceProceed are records (`ph gsd accepted
  list|confirm|resolve`) that stop the affected plans before dispatch and reach their executors' briefs (89); log and
  result fixes (96 b, c). Checks: skip markers count only against a file's base content, `adapter.checks.skip_guards`
  names environment guards, the stop names file and line (92). Hand edits: the first scan after an update takes the
  tree as the baseline and files the flow wrote are not hand edits (93). Evidence: each verify command of a task has
  its own step name and a changed command makes only that obligation stale (97); `ph harness lint` warns on empty
  `smoke_builds` when the stack names a build target and `kit.mjs update` lists keys left at their default (96 a).
  Planning: a contract issue goes only to the side that must change, the contract check reruns before a
  REVISION_CONFLICT is acted on, a passing re-check answers `rerun` (100); an outline revision must keep the manifest
  contract in step, and a conflict carrying contract_changes answers `contracts change` (98); an owner answer is a
  decision record (`ph gsd decide <N> --text ... --plans|--outline|--question`) that re-plans only what it names
  instead of a CONTEXT edit that invalidates research and every planner, research Open Questions about scope are asked
  before the outline (stage Discuss), a contract change marks the plans that use it for re-planning, a conflict about
  one plan re-plans only it (`replanPlans`) (99, 101 F3); `outline check` lists test files a verify command runs that
  no plan owns (101). Prompt text: executor, shared-change, planner and checker templates, gsd-plan and gsd-execute
  skills, kit-adapter.md. Measured check: tests/fb7/, full offline suite 2426 (2 V5A assertions updated to the merged
  `decide` answer); not run on a live phase.

- Thinner default composition (follow-up of the 87 rework; owner 2026-10-24: the goal "workflow mặc định mỏng, logic
  nằm trong verb" was only partly met; design kit-bughunt/thin/THIN.md, one Opus agent per stage). The workflow engine
  provides the helpers every gsd script used to copy (`flow`, `gsd`, `run`, `loadCfg`, `call`, `sha`, ..., plus `pool`,
  `slots`, `serialize`, `turnLock` and `renderPrompt`) as globals; the copied block is gone from all nine scripts (a
  script that still defines one keeps its own). Agent prompt texts are kit-owned templates
  `.agents/workflows/prompts/<name>.md` (shipped prompt text; project templates in `prompts/project/`), rendered by the
  flow verb `prompt` (missing variable = error; `{{#x}}`/`{{^x}}` optional parts) and `plan-prompt <kind>`. Deterministic
  decisions moved to pure flow verbs: `exec-*` (args, setup, handoff, records, branch, verdict, request and fixer
  routing, fix-round end and stall rule, review scope, findings, pause, overlap groups) and `plan-*` (args, prompts,
  skeleton issue book, probes, linked plans, reallocation diff, validation). gsd-execute.js 1887 -> 1465 lines,
  gsd-plan.js 1549 -> 1018; tests hold each at its size (the 700-line budget tests stay skipped). Parity: every
  fake-host run (826 for execute, all plan runs) gives the same agent prompts, options, logs and results, except the
  order of concurrent steps of different plans in 13 execute runs (each plan's own order is unchanged); a run started
  by an old script resumes under the new one. Measured check: tests/thin/, full offline suite 2348: 2334 pass, 1 known
  load flake (F02 lock test, passes alone), 13 skipped; not run on a live phase.

- Kit feedback 88 (owner 2026-10-24: "làm cái pause stop luôn đi"; one Opus agent, note kit-bughunt/r87/design/R88.md):
  a clean stop at a wave boundary. Runtime: `ph workflow stop <runId> [--at wave-boundary] [--reason <text>]` writes
  `<runDir>/stop.json` and kills nothing; `ph runs` shows a pending request; a script that returns `paused` ends the run
  with the new status `paused` (run.json, log `next:` line, watch, metrics; `--prune` keeps it). Flow verb
  `stop-requested [runId]`. Default composition: gsd-execute checks before each wave with work left (graph schedule:
  before each plan start; started plans still commit) and takes `stopAfterWave: N`; gsd-plan checks between planner
  waves and before checker rounds 2+; the paused result says the wave reached and answers `rerun`. Batch mode refuses
  `stopAfterWave`; the streams checker join and review streams run to their end. Prompt text: ph, gsd-execute and
  gsd-plan skills. Measured check: tests/r87/R88*, full offline suite; not run on a live phase.

- Kit rework after feedback 87, plus 86 (owner 2026-10-23/24: "Ok mày làm luôn abc đi, cần subagent thì dùng
  opus"; design kit-bughunt/r87/DESIGN.md; one Opus agent per part, notes in kit-bughunt/r87/design/). The kit owns the
  runtime, the verbs and the invariants; each project owns its workflow composition. Composition (A): kit.json lists
  the nine `.agents/workflows/gsd-*.js` scripts as `composition`; update takes the new kit default only for a copy the
  project has not edited and keeps an edited one even with `--force` (status shows it, with the diff command; pull
  still offers it back); `kit.mjs update`, `ph doctor` and `ph harness lint` check that every flow and gsd verb a
  composition calls exists; INTERFACES.md lists the kit verbs as the stable API; `update --force` without
  `--enable-plugin` says the file mod stays unselected. The gsd-* skills are a kit block plus a project section that
  follows the script; `gsd.*` settings are classified as kit settings or composition policies (INTERFACES 4.3) and
  `ph doctor` notes a policy the project's own script no longer reads. Execute state (B, 83 F1/F3, 86):
  `execute-progress.json` has one writer, the `state-*` flow verbs (plan stages, shared changes, requests, integration
  files, answers, smoke), each checking its contract; raw writes are refused; gsd-execute calls them; every needs-owner
  stop carries `answer: {verb, command}`; a request or shared change against a file in `adapter.ownership.regenerated`
  must name its generator (`via`) and every output. Planning state (B for gsd-plan): `plan-progress.json` and the
  `plan-*` verbs hold the checker, contract, reallocation and recheck bookkeeping; every gsd-plan stop names its
  answer; resume per stage. Invariants (C): `check-weakening` runs inside every gate: a deleted test file, fewer test
  declarations, fewer assertions, an added skip or a changed gate command since the base stops the run at stage
  `Checks` unless the plan declares it in `<check_changes>` or the owner answers `ph gsd allow <phase> --path <p>
  --reason <r>` (`adapter.checks`, on by default, stack defaults for Dart, TS/JS, Python, Go, Rust, Java). Self-repair
  boundary (`self_repair`, on by default): agents a workflow run started cannot write `.agents/`, `.claude/`,
  `AGENTS.md`, `CLAUDE.md`, and nobody edits a composition script or the overlay while a run of the project is live;
  harness-evolve has the composition-evolution procedure (evidence, review, lint, history row `composition`, kit pull
  candidate). Item map (D): docs/ITEM-MAP.md maps items 1-87 to the kit test or composition choice that covers them,
  pinned by a test. Prompt text: gsd-* skills, gsd-planner/executor/code-reviewer overlays (check_changes, loosened
  assertion = high finding), harness and harness-evolve skills, kit-adapter.md, ph skill. Measured check: tests/r87/,
  full offline suite on the merge; not run on a live phase.

- Kit feedback 77-85 from the Flutter port, phase 3 execute waves 1-2 (owner 2026-10-23: "coi feedback xong fix
  tiếp"; every item verified against 41b7117 first, kit-bughunt/fb6/VERIFY.md; one Sonnet 5.5 agent per area, design
  notes in kit-bughunt/fb6/design/). Resume (78, 83 F2): gsd-execute seeds its integration files from
  execute-progress.json, saves them before the integration fixer runs, and the resume gate reconciles an unrecorded wave
  commit holding integration files; one resume test per stop point (after code, transfer, shared, gate, review).
  Unowned paths (77, 80; `gsd.unowned_outside_roots`, default `report`, `stop` is the old rule): a main-tree change
  outside every plan's owns and outside `adapter.ownership.source_roots` is listed in `outsideRoots`, left out of the
  wave commit and no longer stops the run; a path inside the roots still stops, with "commit them separately" as the
  first option; an ownerless tracked file whose only change is line endings is listed in `eolOnly`, never a stop or a
  commit; kit-adapter.md states the EOL contract. Executor (79; `gsd.pending_request_tasks`, default true): task status
  `pending-request` with `blockedBy`, accepted when every path is a request the plan routed; a partial task waiting
  only for routed requests is no owner decision; `ph gsd halt clear --resume` transfers a halted plan's finished
  worktree instead of re-dispatching it; executor observations about the kit go to `kitNotes`, and a request against
  a kit-feedback document is refused into a kit note. Shared step and requests (82, 85, 83 F3; `gsd.request_check`
  auto|tree|off, default `auto`): the shared fixer reports per change and a change it reports applied counts whatever
  the status, its brief bounds checks to the shared files and leaves other failures to the gate; before Commit an open
  request closes when its path changed since the request, when a shared change to that path was applied or cleared,
  or when one read-only resolver finds it present; new verbs `ph gsd shared.clear` and `ph gsd request.clear`, and
  every owner answer (halt, shared, request) goes to owner-answers.json, is logged by the next run and counted by
  `ph review-stats`. Hooks (84): `ph doctor` reports a problem per registered batch-writer MCP server while the file mod
  is off, `kit.mjs install|update` without `--enable-plugin` print that and the hook consequence, and syntax_check
  matches any `mcp__*__(edit|write)_multiple_files`. Stack commands (81; `adapter.command_probes`, default []):
  kit-adapter.md requires every command the stack skill prescribes to be an `adapter.commands` entry or a real wrapper
  subcommand, one sanctioned invocation per tool sharing one pinned SDK; `ph harness lint` runs the probes (fails on a
  rejected command) and warns for a prescribed `node <wrapper> <sub>` no probe or command covers. Prompt text:
  gsd-executor overlay, gsd-execute executor/shared/fixer/resolver prompts, skills gsd-execute, harness reference
  kit-adapter.md, hook syntax_check. Measured check: tests/fb6/ (each test fails before its change), full offline
  suite 2167: 2156 pass, 0 fail, 11 skipped; not run on a live phase.

- Kit feedback 67-76 from the Flutter port, phase 3 planning and wave 1 (owner 2026-10-23: "verify bug rồi sửa lại kit
  cho phù hợp", "giao cho con sonnet 5.5 fix"; every item verified against 0709747 first, kit-bughunt/fb5/VERIFY.md;
  one Sonnet 5.5 agent per area, design notes in kit-bughunt/fb5/design/). Contracts (67, 76 F1; `gsd.contract_check`,
  default true): manifest `produces` may be structured `{symbol, kind, file, signature}` (free text still parses, with a
  warning); `ph gsd verify contracts <phase>` checks that producers write the manifest signature, consumers quote it,
  superseded signatures are gone, consumes edges resolve and every `key_links` `requires` (ancestor widget, provider
  override, registration) is provided by a plan of the same or an earlier wave; gsd-plan runs it after each planner
  wave, after the checker and plan review and at handoff, outside the checker cap; revisers see their manifest entry
  and the consumers of each produced symbol and answer a signature change with CONTRACT_CHANGE, which updates the
  manifest and revises the consumers; each execute gate checks produced symbols exist at their declared file. Hand
  edits (68): `ph gsd hand-edit scan|record|list`; gsd-plan and gsd-execute list plans, artifacts and owned files
  changed outside the flow in `handEdits`; `ph review-stats` counts hand fixes per cause and names a cause seen twice
  as a kit defect candidate. File count (69): `gsd.files_per_plan` (default null: today's 10/15 rule); `outline check`
  applies it to manifest owns before skeleton review; `gsd.checker_reallocate` (default 0) sends plans the checker
  finds too large back to the outline stage. VALIDATION.md (70; `gsd.validation_strategy`, default true): gsd-plan
  renders `<NN>-VALIDATION.md` from the upstream template and the research's Validation Architecture section (upstream
  plan-phase step 5.5, dropped in the port) and tells the checker when Dimension 8 is skipped. forceProceed (71) takes
  `issues: [{plan, dimension}]`; other issues are still revised and accepted ones go to STATE one per line; the old
  `{reason}` form keeps its meaning with a warning. Plan review (72; `gsd.plan_review_check`, default `resolve`, `fresh`
  is the old cycle): after an edit a resolution check of the open issues plus a finder bounded to the changed text; the
  stop counts fixed, still-open and new issues separately. `revisions record` without `--settings` (73) reuses the
  key's earlier settings digest. Owns (74): one grammar for checker, transfer, gate and resume gate; globs are matched
  (a literal path beats a glob, a glob beats a directory); globs in files_modified and unbalanced globs are blockers.
  Worktrees (75): transfer records carry the worktree hash; a worktree whose changes all landed is `transferred` and
  removed after its plan's commit and by `ph worktrees --prune`; a halted plan's worktree stays until it is
  re-dispatched; every removal unlinks all links and junctions inside the tree without following them and refuses
  when one cannot be unlinked; execute and `ph doctor` report leftovers. Re-check (76 F2; `gsd.checker_recheck`,
  default `full`): `incremental` runs the checker agent only on changed and linked plans and none after an
  owns/files-only edit. Prompt text: gsd-planner overlay, gsd-plan planner/outline/reviser prompts, plan-review
  prompts, skills gsd-plan, gsd-execute, ph, harness references kit-adapter.md and paseo-runtime.md. Measured check:
  tests/fb5/ (each test fails before its change), full offline suite on the merge; not run on a live phase.

- Kit feedback 64-67 from the Flutter port: independent and parallel flows, each behind a `gsd` switch whose default
  keeps today's behaviour (owner 2026-10-23; one Opus agent per area, design notes in kit-bughunt/fb4/design/).
  `gsd.plan_flow: streams` (65, 67; default `staged`): each plan gets its own review stream (per-plan lenses, judge,
  edit, a resolution check of only its findings) as soon as its planner finishes, streams run in parallel under
  `max_subagents`, a clean plan is frozen, the next outline wave is planned on reviewed plans, one phase-wide checker on
  the frozen set is the join and sends cross-plan issues only to the plans they name, and a revised plan whose declared
  interface changed re-checks the plans that depend on it. `gsd.execute_schedule: graph` (66.1-2; default `waves`,
  per-wave mode only): a plan starts when the plans it depends on (depends_on, owns or file overlap, earlier tracers)
  are committed, its own obligations gate, review, fix and resolution run per plan, the repo-wide suite and commits go
  through one queue. `gsd.map_mode: per-focus` (66.3; default `whole`): each map focus checks, reviews, fixes and stamps
  on its own; a failing focus reruns alone; one docs commit joins them. `gsd.verify_mode: per-criterion` (66.4; default
  `phase`): one verifier per success criterion plus a phase unit, merged by `ph gsd verification merge`; only criteria
  that need a human go to UAT. `gsd.research_ahead` (66.5; default false): research of a later phase may run while the
  current phase executes; it is `provisional` until the phases it is ahead of complete, then `code-stale` asks for
  `refresh: "code"` of its `## Code APIs` part. `gsd.review_metrics` (64; default true, records only): skeleton review,
  plan review and checker findings are recorded with class and fate per run (`<phaseDir>/prereview/`), confirmed code
  findings carry `plan-catchable`, plan-defect halts, gate failures and fixer rounds are counted, and `ph review-stats
  --stage skeleton|plan|code` prints cost per confirmed finding and escapes per stage. Prompt text: finding-verifier,
  gsd-plan-checker and gsd-verifier overlays, skills gsd-plan, gsd-execute, gsd-map-codebase, gsd-verify, gsd-research,
  gsd-discuss, ph, harness references. Measured check: tests/fb4/ (main path, failure and resume per mode; defaults
  unchanged), full offline suite; no mode run on a live phase yet.

- Kit feedback 57-63 from the Flutter port, phase 2 verify, map and evolve (owner 2026-10-23). Verify (58, a bug since
  the 2026-10-20 integration, narrowed but not closed by G076): per-wave execute ends with one more gate over every
  plan of the run (`batch-<n>.json`), the only evidence it returns, because a wave's gate goes stale once a later wave
  edits the same files; a red phase gate stops with the waves still tracked. Gate evidence hashes only
  `adapter.commands` and `adapter.verify_vocabulary`, so a kit update or another adapter key no longer stales it; an
  owned file edited after the gate still does. Smoke build at execute (57): the first wave that changes a file matching
  `adapter.smoke_triggers` (default: dependency manifests and lock files of common stacks) builds
  `adapter.commands.smoke_builds` once per phase before its gate. Map (59-61): map-check's message names a `## Checked,
  Not Bugs` section for refuted claims; a review fix reply must name every doc with a finding and nothing outside its
  focus (the project hotfix, made the kit's rule); review round 2 checks only the round-1 findings, an incremental map
  reviews only its paths, new claims go to a findings list instead of blocking the stamp, the round-2 prompt carries
  the docs' digest; the ph skill says a hotfixed workflow script resumes with `--resume <run> --name <workflow>`.
  Update safety (62): `kit.mjs update` and `ph doctor` run the gsd workflow argument checks (skeleton lane lenses) on
  the merged overlay. Item 63 (synthesis) is covered by 54-56 (already in), 58, 60 and 61. Measured check:
  tests/fb3/ (each failing before its change; F58 also pins that an edit after the phase gate is stale), full offline
  suite 1905 pass / 0 fail / 11 skipped; not run on a live phase.

- Live model switch (kit feedback 45, owner 2026-10-23: "đổi được hẳn model khi nó đang chạy giữa session"). While a
  workflow runs, its live agents follow their tier: the runner checks `.agents/harness.config.json` every 5 s and,
  when a tier resolves to another model of the same provider, switches each live agent of it through the daemon's
  `set_agent_model` (the Claude Code session keeps running; its next requests use the new model), plus the thinking
  level when the tier names one; it logs `retier <label> <agent>: <old> -> <new>` and the journal entry lists the
  switch. A tier moved to another provider leaves the running agent on its model (logged); a tier without a thinking
  level keeps the agent's thinking. New verb `ph model <agentId|runId> <tier|provider/model> [--thinking LEVEL]`
  switches one kit agent or every live agent of a run. Cost of a switched call is still priced at its start model.
  Prompt text: ph skill, kit-adapter.md section 7. Measured check: tests/fb2/F45B.test.mjs on the fake daemon; not run
  against the live daemon.

- Kit feedback 37-56 from the Flutter port (owner 2026-10-23: "check và sửa bug luôn"; one Haiku agent per item on
  main, merged by the main session). Plan: `gsd.tracer_extra_files` (default 0) raises the tracer plan's file line;
  phase-level checker issues get their revision before a per-plan REVISION_CONFLICT stops the run (37); a checker
  blocker stays open until a checker lists its id in `resolved`, carried into the next checker prompt as "still
  open?" (44); a changed revision input is named, and `forceProceed` is refused on plans the same run wrote (40;
  item 48's ROADMAP wave headers were already out of the hash, G053); plan review reports per-cycle counts (46) and
  records each edited plan that passes its structure check even when the review stops (47); `adapter.commands.
  smoke_builds` (default empty) with `ph gsd check smoke` builds each declared verification target before planning
  (50). Map: CONCERNS Known Bugs carry `Status: verified` with `Evidence:` or `Status: suspected`, map-check rejects
  others, and gsd-map-codebase runs a read-only map review (new agent `gsd-map-reviewer`) whose problems go back to
  the mapper once (41, 43); `ph gsd phase complete` proposes gsd-map-codebase and the harness pass when a phase
  shipped code and no map or no review lens exists (38, 42). Execute: a non-owner fixer's "blocked" no longer stops
  the round before the other fixers' owned changes are transferred and re-gated, and each fixer gets only the
  failures naming its files (51); `ph gsd grant <phase> --path <file> [--plan <id>]` lets a fixer change a committed
  earlier-wave plan's file, offered as a needs-owner option (53); the resume gate breaks an equal-depth owner tie by
  the latest transfer record, and `ph gsd execute adopt` re-records a transferred path after an owner hand fix (54,
  56); a fixer's stop says when its last edit was not followed by a test run (55). Runtime: a workflow `agent()`
  resolves its tier from the current overlay at each call and logs a tier change (45); the runner records its exit
  reason (signal, uncaught error, unsettled await) in run.json and log.txt, and watch-run prints the resume command
  (39); `ph doctor` and harness lint list git-ignored paths the adapter uses that `worktree_setup` does not set up
  under worktree isolation (49; `ph gsd halt clear` already existed); `ph context --self` prints the compact reminder
  threshold (52). Prompt text: gsd-codebase-mapper and gsd-plan-checker overlays, new kit agent gsd-map-reviewer,
  skills gsd-plan, gsd-execute, gsd-map-codebase, gsd-verify, ph, harness references. Measured check: tests/fb2/
  (each failing before its change), full offline suite 1872 pass / 0 fail / 11 skipped; not run on a live phase.

- Bug-hunt fix pass, all other areas (owner-approved 2026-10-23: fix every verified group, design groups per the
  owner's kit-feedback suggestions, GSD-related policy kept as upstream GSD does; kit-bughunt dedup/VERIFIED-ALL.json,
  one Haiku agent per group, merged on bughunt-fixes). 157 groups across plan, plan review, research, revisions,
  verify, quick, debug, map, new-project, workflow engine and CLI, ph verbs and help (`--help`/`-h` on every verb),
  Windows (`.cmd`/`.bat` and `.ps1` resolution through PATHEXT), hooks, installer, harness-files mod, pricing and the
  two plugins. Owner design choices: only blockers revise, stall or cap a checker, skeleton or quick loop, warnings are
  carried (feedback 13, 20); the file line scales with `plans_per_phase` (20); checker cap and stall count per plan
  (9); plan review converges on high, carries medium/low as advisories, caps by trend and re-reviews its last edit (16,
  17); delegated discuss mode (8); plan-review edits and each finished plan are recorded at once (18, 20); revision keys
  hash what each judgement reads (3, 14). Feedback 2: gsd-plan holds only its phase lease, execute, debug and quick keep
  the code-root lease, `ph gsd commit` takes a git writer lock, so planning phase N+1 overlaps executing phase N.
  Feedback 22: optional `adapter.dependency_probe` (argv, default unset) runs at handoff on the plans' structured
  `<path>: dependency <name> [<constraint>]` lines and stops needs-owner at Dependencies on failure. Feedback 26:
  `adapter.ownership.regenerated` globs (default empty) and line-ending-only changes outside owns are dropped at
  transfer with a log line; executors delete their scratch files. `ph gsd phase uat-passed` follows upstream GSD: a
  verified gap resolution and a skipped test with a reason no longer block (GSDC-16 wording updated). Kept as GSD does
  (owner 2026-10-23): research reuse does not hash STATE.md (G051), standalone plan review adds no deterministic size
  rule (G042), every UAT issue blocks (G099); kept as is: the skill-usage log is not rotated (G171). G144 (owner chose
  option 1): an `agent()` call without `timeoutS` under an armed watchdog waits in `wait_timeout_s` slices until the
  watchdog stop (`agent_stop_s` of model time), so a long turn is no longer nulled at 3600 s wall; unarmed waits and an
  explicit `timeoutS` keep the cap (paseo-runtime.md, INTERFACES.md). Prompt text: the
  gsd-plan-checker overlay (blocker-only gates, scaled file line, task limit, research questions answered in a plan),
  gsd-planner overlay (dependency lines), skills gsd-plan, gsd-quick, gsd-execute, gsd-debug, gsd-discuss, gsd-verify,
  gsd-research, gsd-map-codebase, ph, harness references, INTERFACES.md (role catalog 4.2, worktree_setup,
  code_review). Integration commits keep generated role files untouched (G026 rule moved to the overlay) and
  `.planning/requirements/tools.md` at its phase base (OFFC-25). Measured check: one regression test per group in
  tests/bughunt/ (failing before each fix), full offline suite 1806 pass / 0 fail / 11 skipped on Windows; not run on
  a live phase or in the Paseo app.

- Bug-hunt fix pass, execute flow (owner-approved fix brief 2026-10-23, kit-bughunt FIX-BRIEF; groups G054-G092, G006,
  G020, G126; kit-feedback 1, 19, 21, 23-36). Safe resume: a nested path belongs to the plan owning it most specifically
  (the hotfix of feedback 31, done on normalized owns); a commit of the run whose commits.json record failed is
  reconciled from its `Plans:` trailer; a commit between runs that touches no plan-owned file is accepted; new adapter key
  `adapter.ownership.ignore` (default empty) for notes kept during a run. `ph gsd halt clear <N> --plan <id> --reason`
  records the owner's answer; the rerun dispatches the plan with it, and skipped (halted, blocked) plans are listed in the
  result. Requests route by path boundary and owns forms; a request no open plan owns, and each plan's
  `<shared_changes>` (now `<path>: <change>` lines, carried per execution wave in the handoff), are made by one
  integration fixer owning exactly those paths before the gate and committed with the wave (feedback 21, 36; no
  trailer exemption). Fix rounds judge an unresolved fixer on a fresh gate (feedback 28, 30); a failure naming no file
  stops instead of an integration fixer owning nothing; batch mode gives unplaced failures to an integration fixer.
  Stray main-tree edits stop before the gate and the review (feedback 35); fixers return out-of-owns changes as
  requests. Review: records carry a stamp and are replayed on unchanged code, a rerun after a fix pass runs only the
  resolution check (feedback 33, 34), one more fixer pass covers findings still unresolved, a resolution call with no
  answer fails with a resume hint instead of an unresolved verdict (feedback 32), verifier evidence reaches the owner,
  deferred.md lines are written once; the agent-call digest leaves out HEAD and the run's own records. Gate evidence:
  a changed obligation command is stale, a gsd setting edit is not, numbers are taken exclusively, attribution hooks
  answer by failure id and their failures are noted, evidence parsers get stdout and stderr apart. Handoff writes a
  manifest last and execute refuses a stale or cut-short handoff. Also: executor task coverage (empty or skipped is not
  done), transfer intent record, `--end-of-options` for revision arguments, evaluation-scope walks the whole history
  (`truncated` when a cap is hit), named git commit timeouts, STATE wave line written once, lease refusals name the
  holder's workflow, a dead claim of the lease is reclaimed, gsd-flow verbs read stdin only when they take input, plan
  frontmatter errors are not runnable, review-record plan ids, junction-safe review scope, quoted SUMMARY key-files.
  gsd-plan stops at Discuss on unanswered blocking anti-patterns. Prompt text: the overlays of gsd-code-fixer (no
  worktree, out-of-owns requests), gsd-code-reviewer (workflow severity words), gsd-executor (no WINDOWS ledger,
  task coverage) and gsd-planner (`<path>: <change>`), finding-verifier (batched verdicts), the
  gsd-execute, gsd-plan and gsd-discuss skills, kit-adapter.md section 4. README: critical and high block (the code's
  rule). Changed tests: ADPT-17 fixture steps carry the requested argv; the exec test world ignores fail.flag; CONF-11
  and ADPT-16 golden tables gain `ownership.ignore`. Measured check: tests/gsd-flows/bughunt-execute.test.mjs and the
  full offline suite; not run on a live phase.

- planning-panel targets Paseo 0.12.0 (manifest requirement and `@getpaseo/plugin`), like office: the 0.12.0 daemon
  refuses a 0.11.2 plugin. PANL-01 pins both plugins to 0.12.0. Measured check: the full offline suite.

- Owner-approved code review switches, 2026-10-22 ("tùy dự án mà chủ quyết định"): gsd-execute reviewed the plans of a
  wave one after another with one reviewer, and no project setting could change that. New `gsd.code_review`
  `{max_concurrent, reviewers}`: `max_concurrent` plans are reviewed at once (finding verification and the resolution
  check included), `reviewers` adds independent reviewers of every plan, each with its own model and effort; their
  findings are kept apart (ids `R2-`, `R3-`). Review records and `deferred.md` are written one at a time, because
  review-record renders REVIEW.md from every record. The kit default `{max_concurrent: 1, reviewers: []}` keeps the
  old behaviour. The review-stats tests are renamed RVST-01..03 (REVW-01..03 already named review-rule tests).
  Prompt text: kit-adapter.md section 4. Measured check: REVW-07/08 and the full offline suite; not run on a live
  phase, so the wall-time gain is not measured.

- Owner-approved shipped price table and review measurement, 2026-10-22 ("1 2 luôn", after comparing WildEraV6's
  own tools with the kit): (1) the kit ships `.agents/model-prices.json`, the list prices of every model in
  `paseo/providers.json` plus the fast variants, each with its source page and check date (Claude models compared with
  the official pricing page on 2026-10-22, the others taken from the 2026-10-19 check of a live project). Prices belong
  to the providers, not to a project; without a table every `costUsd` was null, and the daemon's own estimate is wrong
  through the proxy. The file is kit-owned: `update` refreshes it unless the project edited it. (2) `ph review-stats
  [--phase NN]` reads every phase's `review/*.json` records (not `_workspace/review-metrics.jsonl`, which a resumed run
  appends again): findings by severity and gate status, verdicts of gated findings, confirmed findings resolved,
  likelihood against findings judged real or false, defect classes; `ph review-stats outcome PLAN:FINDING
  fixed|not-hold|duplicate|wont-fix` records the later fate of a finding. Prompt text: the ph skill, kit-adapter.md
  section 11. Measured check: PHCL-14, RVST-01..03, the full offline suite, and a read-only run on the office phase's 12
  records (68 findings, none gated).

- Worktree setup, 2026-10-22 (owner asked for it and approved copy as the default with link as an option: "ok làm
  đi"): `git worktree add` checks out tracked files only, so on the office phase executors in harness worktrees had no
  `plugins/office/node_modules` and could not typecheck or test; a `paseo.json` worktree setup never ran (Paseo does
  not create these worktrees) and a hand-run watcher copied the folder in. New adapter entry
  `adapter.worktree_setup` `{copy, link}` (default empty): every new worktree of `ph spawn --worktree` and workflow
  isolation gets these git-ignored paths from the checkout before its agent starts; any problem (malformed or
  overlapping path, missing in the checkout, a link, not git-ignored) removes the worktree and fails the start.
  `link` makes a directory junction (symlink on POSIX); removal through the kit drops the links first (git 2.55 on
  Windows also leaves the target alone, checked by hand). `ph doctor` and `ph harness lint` report the same
  problems. Prompt text: kit-adapter.md (section 4 row, section 8 lint list) and the ph skill. Measured check: the
  new PHCL-31/PHCL-04/HARN-07 tests and the full offline suite; not yet run on a live phase.

- Owner-approved watchdog thresholds, 2026-10-22 ("mở các ngưỡng lên"): both live projects had loosened or disabled
  the watchdog (one disabled it entirely on 2026-10-16; the office project raised the nudge to 45 min, piecemeal to 40,
  reread to 6), and 39 % of one project's piecemeal warnings hit read-only reviewers. Shipped defaults now:
  `agent_nudge_s` 2700 (was 900), `agent_stop_s` 5400 (was 1800, and must stay above the nudge: 1800 under a
  2700 nudge stopped agents before any nudge), `watchdog_same_file_reads` 6 (was 3), `watchdog_reads_without_write`
  40 (was 15). Unchanged: `watchdog_repeat_calls` 3 and the stuck-tool limits, which caught the only real hangs. The
  watchdog code and its messages are unchanged. Prompt text: the ph skill table and the numbers in
  `paseo-runtime.md` (kit region, digest updated). Measured check: FLOW-38, HARN-01, the watchdog tests (now with
  fixed small thresholds) and the full offline suite.

- Owner-approved run-mode pointer and stop reasons, 2026-10-22 (after reading WildEraV6's 250 runs: 37 stopped
  mid-phase with no reason recorded, and the new kit records none either): `ai-orchestrator` gains "Choosing how to
  run", which sends project work with `.planning/` to the GSD skills and other work to the existing execution-mode
  decision tree, team patterns and workflow recipes of the harness skill instead of a new table. `ph archive --run`
  takes `--reason`, writes `stopReason` into run.json and puts the stopped run into the metrics ledger at once (a killed
  runner never records itself); `ph evolve-stats` counts stopped runs per workflow by reason. Prompt text: the
  ai-orchestrator skill, the ph skill and kit-adapter.md section 11. Measured check: PHCL-20, EVOL-07, HARN-17 and the
  full offline suite.

- Owner-approved main-session skill and null counting, 2026-10-22: the owner states `ai-orchestrator` is their own
  skill, so it is no longer carried as protected method text (D-111): its PROVENANCE entries, source fixture and NOTICE
  are removed and HARN-17 checks the kit text. Its description now says when to trigger, with English and Vietnamese
  phrases ('tự lái', 'giao cho agent', 'chạy song song'), and a new section "Accepting an agent's work" (after the
  Opus 5.5 guide): check each agent's evidence before accepting it, confirm N results for N items, have a different
  agent confirm a deciding conclusion, an agent that stopped without a reply produced nothing. `ph evolve-stats`
  counts quota and rate-limit nulls, and an empty reply with no output tokens, as infra: on the office phase the
  executor's 7 nulls move from 4 agent / 3 infra to 0 agent / 7 infra. Measured check: HARN-17, EVOL-01, the full
  offline suite; the skill change is not yet observed in a live session.

- Owner-approved skill fixes, 2026-10-22 (owner request after the Claude Code team's skills write-up: "làm ngay sửa
  bug", "trigger cả tiếng anh các tiếng việt luôn"): the gsd-research description held an unquoted "Standalone: never",
  so its front matter was not YAML and Claude Code listed the skill without a description; it is quoted, and SKIL-01
  checks every shipped SKILL.md front matter. The 13 GSD skills and ph end their descriptions with trigger phrases in
  English and Vietnamese. New hook `skill_usage.mjs` (PreToolUse Skill) logs each skill the model invokes to
  `_workspace/skill-usage.jsonl`, and `ph evolve-stats` lists every project skill with its count. kit-adapter.md
  section 6: a `## Gotchas` section in the stack skill, trigger-style descriptions in the owner's wording, quoting.
  harness, harness-evolve and ai-orchestrator (protected method text) are unchanged. Measured check: SKIL-01..03, the
  hook registration tests and the full offline suite; the trigger phrases are not yet checked with live 3 + 3 trigger
  requests.

- Owner-approved kit rules, 2026-10-22 (owner request after reading the claude.dev posts on Opus 5.5, effort and agent
  automations; owner judged the AGENTS.md block outdated and approved the cut with "Gật"): the AGENTS.md block keeps only
  rules nothing else enforces. Added: report to the owner under **Blocked on me / Changed / Found**, mark unconfirmed
  claims `[UNVERIFIED]` with where you looked, say when an agent stopped without a reply. Kept: fix the product, not the
  fixture; clean up only what you created; state files are written by scripts. Removed, because code or another always
  present text already carries them: File I/O (io guard reminders, first_prompt_note), Definition of Done (plan
  must_haves and the gate), polling and next: lines (every ph command and the ph skill), quota retries (NEVER_RETRY),
  preflight (harness skill), paths not content (max_prompt_bytes), worker messaging (worker deny list); the io guard
  reminders now start with "File I/O: " instead of pointing at the removed AGENTS.md section. The code fixer
  of gsd-execute runs at effort `high` on its tier unless `gsd.roles.fixer.effort` is set (kit-adapter.md section 7).
  `ph evolve-stats` suggests a `--budget` of 4 x a workflow's median output tokens per run. Measured check: HARN-14,
  HOOK-24, EVOL-06, REVW-05 and the full offline suite; the effect on live runs is unmeasured.

- Owner-approved review rules, 2026-10-22 (owner request after reading the Claude Code team's code-review write-up,
  "chỉ làm review trước"): the code review of `gsd-execute` gets the lines each plan changed (new flow verb
  `changed-lines`: uncommitted hunks, all of a new file, or the plan's commit) and marks a finding outside them, by more
  than 3 lines, that the reviewer does not say the change caused (`introduced`) as `pre-existing`: recorded in
  `deferred.md`, never verified, fixed or blocking. A finding names its defect `class` and every `instances` place, and
  the verifier, the fixer and the resolution check see all of them. A second, independent `finding-verifier` decides
  findings the first left uncertain before the owner is asked. `review-metrics.jsonl` adds `preExisting` and
  `secondVerifier`. Prompt text: the reviewer prompt in `gsd-execute.js`, `finding-verifier.md`, the gsd-execute skill
  and lens-writing rules in `kit-adapter.md` (what failure looks like, skipped paths, file-and-line evidence, capped
  nits). Measured check: `tests/gsd-flows/review-rules.test.mjs` (6 tests) plus the full offline suite; not yet run on
  a live phase, so the effect on review rounds is unmeasured.

- Owner-approved Office plugin, 2026-10-21: `office` is a native port of habblaud's drawing code (MIT,
  `LICENSES/habblaud-MIT.txt`, commit in `NOTICE.md`) into a new read-only plugin, id `office`, that replaces
  swarm-map. Data comes only from the official Paseo API; the usage slot stays empty until the owner supplies the API;
  strings are English, in a strings table. swarm-map is removed and the machine plugin list is now planning-panel and
  office (`kit/machine/plugins.mjs`). The Paseo app compiles plugin client code with Hermes, which rejects class
  syntax: the office client is class-free and the OFFC-25 gate (`tests/ui/office-hermes.test.mjs`) fails on any class.
  The plugin is pinned to SDK `@getpaseo/plugin` 0.12.0 (manifest requirement paseo 0.12.0). Desktop only; mobile not
  tested. The D-12 spike measurement was waived by the owner on 2026-10-21 and is still owed (`07-SPIKE.md`
  SPIKE_WAIVER: provisional ZOOM_LEVELS [2, 3], TINT_LEVELS 2); this entry claims no measurement, no visual check in
  the app and no spike pass. Measured check: `tsc --noEmit -p plugins/office` exit 0; `node --test
  "tests/ui/*.test.mjs" "tests/machine/*.test.mjs"` 432 tests, 423 pass, 0 fail, 9 skipped (the retired OFFC-10 spike
  tests), exit 0. Operator: run `paseo plugin ls`; if it lists swarm-map, run `paseo plugin remove swarm-map`.
  Supersession ledger: `.planning/requirements/office.md` (OFFC-23, OFFC-25, HARN-15, D-10). The owner delegated the
  approval and the wording of this entry to the main session on 2026-10-21 ("Tự chốt").

- Owner-approved evolve metrics, 2026-10-21 (owner request after reviewing the eval/hillclimbing article: measured
  data for `harness-evolve`): workflow journals record each call's `agentType`, `role`, `roleHash` and `effort`;
  every ended run appends one line to `_workspace/harness-metrics.jsonl` (kept by `ph runs --prune`); new
  `ph evolve-stats` prints the ledger per agent version and per workflow, with `null` reasons split into agent,
  infra and other causes, and `--import` adds older runs. Kit-authored prompt text: `kit-adapter.md` section 11
  (sort failures by cause first, compare versions only with at least 5 runs each, judge on runs the change was not
  tuned on, cost at the same results, `measured:`/`not measured` in the history Reason) and the ph skill; protected
  Harness method text is unchanged. Measured check: `tests/workflow/evolve-stats.test.mjs` plus the full offline
  suite; not yet run on a live project.

- Owner-approved tier policy, 2026-10-20: kit-authored adapter/runtime guidance keeps model, thinking and native
  `features.fast_mode` in one project tier, batches owner-requested mapping updates and uses tier references by
  default instead of duplicate Fast tiers. Existing runtime feature forwarding is reused; protected Harness/GSD
  method text and neutral shipped model defaults remain unchanged. Tests cover on/off tier propagation and
  direct-model bypass. Bounded live evidence (`.planning/integration/tier-fast-mode-live.md`) confirms tier
  values reach Paseo but does not qualify effective Fast: the Opus ON response still reported standard speed.
  Direct native CLI loopback request capture emitted `speed:fast` for Opus 5.5, not Haiku/Sonnet 5.5 in the tested
  invocation (`.planning/integration/native-fast-request-evidence.json`); no upstream capability is inferred.

- Owner-authorized live adapter fix, 2026-10-20 (LA-01/02, D-111): kit-authored generation overlay now requires
  stable target identities and a positive/negative protocol self-check before readiness. Added an explicit
  opt-in adapter check using existing hook/coverage contracts; lint stays structural and protected method text
  stays unchanged. Measured checks and live requalification instructions: `.planning/integration/close-live-findings.md`.
  Offline regressions alone did not close HARN-04 / CR-HAR-09. Subsequent fresh Node HTTP and compiled C#
  generator runs invoked installed harness Skill and passed selector/evidence checks, negative controls,
  lint and 40 fresh trigger requests; bounded live qualification closed both items. Main independently reran
  the repaired selector checks. Evidence: `.planning/integration/requalify-adapters.md`.

## [0.0.1] - 2026-10-20

First release of the from-scratch kit (owner decisions D-109, D-110, D-111, approved 2026-10-20; specification
`.planning/REQUIREMENTS.md`). Measured check: `npm test` green offline (fake daemon, fake clock, temp projects).

- Install and update into a project (`kit.mjs install|update|status|pull|help`): digest-tracked kit parts, the
  AGENTS.md block, the `.gitignore` block, `CLAUDE.md` import, kit hook registrations, optional harness-files mod
  activation (`--enable-plugin`).
- Machine setup (`kit.mjs machine check|apply|export`): additive Paseo provider patch with the worker deny list and
  the main-session deny list (`Agent`, `Workflow`), kit Paseo plugins, `kit-init` user skill links.
- One config loader (`.agents/harness/config.mjs`): kit defaults plus the project overlay
  `.agents/harness.config.json`, closed validation, `adapter` and `gsd` sections; tiers ship unconfigured.
- `ph` CLI: doctor, spawn, fanout, send, watch, result, team, context, compact-self, stop, archive, task, freeze,
  worktrees, workflow, watch-run, run-stats, runs, gsd, harness lint, config.
- Workflow engine (`ph workflow`): deterministic scripts, journal and resume, budgets, admission, model-time
  watchdog, worktree isolation, session agents; agent options `detail` and `timeoutS` and the `runId` global for the
  GSD scripts.
- Harness-files mod (`read_ranges`, `edit_multiple_files`, `write_multiple_files`) with a manifest-verified backend.
- Hooks: context guard, io guard, adapter-driven syntax check, long-command guard.
- GSD core: vendored upstream snapshot (open-gsd/gsd-core `next` @ 274f8ca), generated agents and method texts with
  kit overlays, the ported `ph gsd` verbs, GSD skills and workflow scripts (map, new project, discuss, research, plan,
  plan review, execute, verify, quick, progress, pause, undo, forensics, debug).
- Harness method skills carried unchanged except inventoried adapter regions: `harness`, `harness-evolve`,
  `ai-orchestrator` (HARN-17, D-111).
- Paseo plugins (not installed into projects): swarm map and planning panel.
- Owner-authorized review/fix pass, 2026-10-20 (the approved specification and final-integration task): closed
  cross-area cleanup, pagination, byte-hashing, doctor, adapter evidence and roadmap-coverage defects; completed
  batch-worktree accepted-dependency seeding. Regressions exercise actual runtime consumers with offline fakes.
- Area fixes harden install containment and retirement, machine secret scrubbing and link rollback, file-tool
  recovery and alias handling, hook concurrency, workflow sessions/deadlines, GSD resume/review/commit gates,
  and read-only panel loading/aggregation. GSD research routing adapter wording now offers explicit refresh for
  stale/blocked reports (GSDF-13); protected harness method and vendored GSD bodies remain unchanged (D-111).
- Evidence: full offline `npm test`, all four former TODO tests activated, source-provenance and vanilla scans,
  plugin type/host-bundle checks and release check; details and manual-only acceptance still owed are recorded
  in `.planning/integration/code-final.md`. No live generator acceptance is claimed.
