---
name: gsd-execute
description: "Executes a planned GSD phase wave by wave through the gsd-execute workflow - executors per plan, build/test/obligation gate, bounded code review and fixes, orchestrator commits. Use when the owner asks to execute, build or implement a planned phase, resume an interrupted execution, or run its gap-closure wave. Not before the phase has handoff files (plan it with gsd-plan). Trigger on: 'execute phase 3', 'build the planned phase', 'resume the execution', 'chạy phase 3', 'thực thi phase', 'làm phase này', 'chạy tiếp execute'."
---

# gsd-execute

<!-- PASEO-HARNESS-KIT START: kit-owned; project text belongs outside these markers -->
## Kit contract

Method text: the orchestration of upstream `execute-phase` is the workflow script below; for each plan follow `.agents/gsd/generated/workflows/execute-plan.md` (generated upstream text, unchanged; the executor's deviation rules are in the role body once, and `.agents/gsd/generated/executor-rules.md` does not repeat them), then apply `.agents/workflows/gsd-overlay.md` and the project section below (overlays win).

The workflow is the project's composition `.agents/workflows/gsd-execute.js`: a script of kit verbs and kit steps (the engine global `executeSteps`: the steps its schedules share, each returning its stop with the answer) that the project owns and evolves. This block is the kit's contract for every composition; the project section below the markers describes what this project's script takes and returns.

Run: write the args file `_workspace/args/gsd-execute.json` (its fields are in the project section), run `node .agents/harness/ph.mjs workflow --name gsd-execute --args-file _workspace/args/gsd-execute.json --detach` and wait as its `next:` line says. A run that died is continued with `node .agents/harness/ph.mjs workflow --resume <runId>` (finished agent calls replay from the journal); a stopped run is answered, then run again with the same args.

Result statuses (the success statuses, stages and fields of this script are in the project section):
- `needs-owner`: show `stage`, `reason` and the numbered `options`, with the items the result lists for that stage. The answer is the verb the result names (an option, or the answer line of the stop, such as a `ph gsd ... clear` verb): run it as written, then run again with the same args. A stop that names no verb is answered by fixing the tree or the inputs it names, then running again. Quota or rate limits never offer retry-now: report the reset time.
- `refused`: another run holds the lease or lock the reason names; nothing was dispatched. Wait for it to end, then run again.
- `failed`: report the reason and the problems the result lists.
- Schedules (`gsd.execute_schedule`): `waves` (the default) codes, gates, reviews and commits one wave before the next; `graph` is a rolling pool: each plan starts as soon as the plans it waits for are committed, at most `gsd.parallelization.max_concurrent` executors at a time, and with `gsd.isolation: worktree` executors run beside the gates. Both run the plans gsd-plan wrote. For many plans that can run in parallel, set `graph` rather than writing a pool script; the project section says how this script runs it.
- Starting the next phase before this phase's gsd-verify passes makes the phase's gate evidence stale: a later phase changes files the gate covered, and then every evidence file is stale. gsd-verify stops needs-owner instead of sending those verdicts to the verifier. The answer is `ph gsd evidence refresh <N>`: it reruns the phase's batch gate on HEAD (the same plans, obligations and suite) and prints the new evidence path. Rerun gsd-verify with that path.
- Never edit the flow's state or record files by hand (progress, transfer, halt, request, answer and revision records, run journals under `_workspace/_runs/`): only the run and the `ph gsd` / `gsd-flow.mjs` verbs write them. Never edit the workflow script to get past a stop: composition changes go through harness-evolve between runs.
<!-- PASEO-HARNESS-KIT END -->

## Project composition

This section is the project's (outside the kit markers; kit updates never change it). It describes `.agents/workflows/gsd-execute.js` as this project runs it: args, switches, stages and result fields. harness-evolve changes it together with the script; seeded from the kit default.

### Run (GSDF-93)
Args file `_workspace/args/gsd-execute.json`: `{"phaseDir": ...}` plus `wave` (N), `plans` (`"03-01,03-02"`), `gapsOnly` (true) or `files` (an explicit review file list for the per-plan reviews; the batch phase review always covers the whole phase diff). Run `node .agents/harness/ph.mjs workflow --name gsd-execute --args-file _workspace/args/gsd-execute.json --detach` and wait as `next:` says. Never start execution from inside a `ph` agent worktree or on a `harness/*` branch (the run refuses and lists stranded commits and dirty files).

### Pause at a wave boundary (kit feedback 88)
- `stopAfterWave` (N, integer >= 1) in the args ends the run `paused` once wave N is committed and tracked, before a later wave starts. `node .agents/harness/ph.mjs workflow stop <runId>` (default `--at wave-boundary`, optional `--reason`) asks a running run to do the same at its next boundary; it kills nothing.
- Waves schedule: the run checks before each wave that has work left, so a stop never lands mid-wave: the running wave finishes its executors, gate, review and commit first. Graph schedule (`gsd.execute_schedule: graph`): no new plan starts (a plan of a wave past `stopAfterWave`, or any plan once a stop request is seen); the plans already started run on to their commit, then the run pauses (`notStarted` lists the plans held back). Batch mode commits once after the last wave: it refuses `stopAfterWave` and logs a stop request it cannot honour.
- Result `paused` (stage `Wave`): `reason`, `pausedAt {by: stopAfterWave | stop-request, afterWave, nextWave}` (`afterWave` is null before the first wave) and `answer` (verb `rerun`). After a stop request, rerun with the same args (or `ph workflow --resume <runId>`); after `stopAfterWave`, rerun without it or with a higher one (the same args pause again at once). The rerun goes on with the next wave; the committed waves stay tracked. The run's `run.json` status is `paused`; `ph runs` shows it, and a running run with a pending request as `stop requested`.

### What the run does
Summary; the full rules are in `references/run-details.md` (read the part that matches a refusal, a stop or a result field before you explain or answer it). Every stop carries its answer as `answer: {verb, command}`: run that command, then rerun with the same args.
- Refuses a phase without `handoff/`, a handoff that no longer matches the plans (plan again), a `wave` while lower waves are incomplete, and `gapsOnly` when a plan lacks `gap_closure`. Gap-closure handoffs run like any other (no cap of one gap wave). Codebase-map drift never stops the run: the result lists `remap`, `advisories` and `mapDrift`.
- Safe resume: before every dispatch the changed files are matched to plans (owns: a path, a directory or a glob). An unowned path, a foreign HEAD move, or commits without a SUMMARY stop `needs-owner` with one command per problem (`ph gsd grant`, `ph gsd commit adopt <N> <sha> --reason`, restoring a file, `git revert`). Line-ending-only files (`eolOnly`) and paths outside `adapter.ownership.source_roots` (`outsideRoots`) are reported, not stops. A hand fix to a transferred file is recorded with `gsd-flow.mjs adopt`; a hand edit with `ph gsd hand-edit record`. All resume state is in `execute-progress.json`, written only by the flow's verbs.
- Halts (Rule 4, checkpoint, failed executor) skip the plan and its dependants (`skipped`): answer with `ph gsd halt clear <N> --plan <id> --reason "<answer>"` (add `--resume` when the finished worktree stands) and rerun.
- Requests and shared changes: a request for a file another open plan owns reaches that plan; a file no open plan owns is made by one integration fixer before the gate; the plans' `<shared_changes>` are made before the wave's executors. Stops are answered with `ph gsd shared clear`, `ph gsd request clear` or `ph gsd grant`. Executors' `kitNotes` and `pendingRequestTasks` are listed in the result.
- Issues a gsd-plan `forceProceed` accepted stop before the plans they affect: `ph gsd accepted confirm|resolve <N> --id <AI-n> --reason`, or replan.
- One `gsd-executor` per plan, at most `gsd.parallelization.max_concurrent` at a time; with `gsd.isolation: worktree` the orchestrator transfers each plan's owned changes and discards the worktree after its commit (`worktrees`, `leftoverWorktrees`; `ph worktrees --prune`).
- Checks: a weakened test or gate file, or a changed gate configuration, that no plan declares in `<check_changes>` stops at Checks: restore it, or `ph gsd allow <N> --path <file> --reason`.
- Smoke build once per phase when a file matching `adapter.smoke_triggers` changes.
- Gate after each wave (`per-wave`) or once (`batch`): adapter gates, build, tests, every plan obligation, and earlier plans' obligations the wave's diff touches; evidence files under `<phaseDir>/evidence/`; in `per-wave` one more gate over the whole phase after the last wave (the phase's evidence). Hung tests are named, a runtime crash stops with verb `rerun`, and fixers run tests only through `ph gsd test-run`.
- Review after green: `gsd-code-reviewer` per plan, `finding-verifier`, fixer passes and a resolution check; non-blocking and pre-existing findings go to `<phaseDir>/deferred.md`.
- Commits by the orchestrator only, with a `Plans:` trailer, recorded in `<phaseDir>/commits.json`.
- Schedules: `waves` (default) finishes each wave before the next; `graph` (needs `per-wave`) starts each plan when what it waits for is committed and commits ready plans in batches after a repo-wide suite.

### Results
- `executed`: run `gsd-verify` with `evidence` = the result's evidence list (in `per-wave` that is the one phase gate file). When the result has `skipped`, report those plans first (halted or blocked): the phase is not complete.
- `nothing-to-run`: follow `route` (verify, complete, plan-gaps, uat, stuck: answer the halt named with `ph gsd halt clear`, never "done").
- `needs-owner`: show stage, reason and options. Quota or rate limits never offer retry-now: report the reset time. A Rule-4 or checkpoint result needs the owner's decision; a red tracer wave starts no later wave. A Fix stop whose reason says `last edit unverified` means the fixer's last edit has no build or test run after it: run the failing tests before any hand fix.
- `refused` / `failed`: report the reason. `refused` names the holder: a plan or an execute of this phase (`phase-<NN>` lease), or a debug or quick run on the code root.
