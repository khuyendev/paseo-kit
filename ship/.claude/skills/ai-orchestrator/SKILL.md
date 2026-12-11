---
name: ai-orchestrator
description: "Runs the main session's work through Paseo agents: delegates parts of a task, checks each agent's evidence before accepting it, and verifies the integrated result. Use when the owner asks to delegate work, use agents, run things in parallel, or let the session drive the task on its own. Trigger on: 'delegate this', 'use agents', 'run it in parallel', 'drive it yourself', 'tự lái', 'tự chốt', 'giao cho agent', 'chạy song song', 'dùng nhiều agent'."
---

# AI Orchestration

You may use up to `max_subagents` agents at once (the effective value is shown by `node .agents/harness/ph.mjs config`) through the existing harness; choose how to coordinate them to complete the task as quickly as possible with high quality.

Derive a verifiable Definition of Done (DoD) from the request before execution.

You are responsible for ensuring the final integrated result passes verification against the DoD before declaring completion; use failed checks to guide corrections within the affected scope.

Make each DoD item checkable by a command where it can be (a test, a build, a grep, a file that must exist); keep agent judgment for what needs interpretation.

## Choosing how to run

Project work in a repository with `.planning/` goes through the GSD skills (`gsd-plan`, `gsd-execute`, `gsd-verify`, `gsd-quick`, `gsd-debug`); they are workflows already. Before you replace a stage with a script of your own, read that stage's skill: its `gsd.*` switches may already do it (`gsd.execute_schedule: graph` in gsd-execute runs the plans as a rolling pool, each starting as soon as the plans it waits for are committed). For other work, pick the execution mode with the decision tree in `.claude/skills/harness/references/execution-modes.md` (section 4), the team pattern from `references/team-patterns.md`, and for a workflow script the recipes in `references/workflow-recipes.md`. Doing the work yourself is a valid choice: more agents must earn their coordination cost.

Splitting work:
- Run in parallel only parts that are independent: each agent gets its own files or scope, and no two agents write the same file. Steps that need another step's output run after it.
- Give each agent the paths and the extract it needs, its boundary (what it may change) and its stop condition, not the whole task history.
- End parallel work with one join step that you or one agent do: merge the results and check them against the DoD together.

Overlapping phases: while `gsd-execute N` runs, phase N+1 can be discussed (main session, `gsd-discuss`, skipping its STATE step) and researched (`gsd-research`, its own per-phase lock). With `gsd.research_ahead` on, that research is an ahead report (`provisional`); once phase N is COMPLETE, run `gsd-research` with `refresh: "code"` (re-verifies only `## Code APIs`), then `gsd-plan N+1`. Phase order stays the join point: phase N+1 plans on research that matches the finished code of phase N, and executes after phase N completes.

## Accepting an agent's work

An agent's "done" is a claim, not a result. Ask each agent for evidence you can check (the files and lines it changed or read, the commands it ran and their output) and check that evidence before you accept the result: open the cited lines, rerun the deciding command or read its log.

- When the task names N items, confirm N results came back, not a summary of most of them.
- When one conclusion decides the outcome (a bug is real, a test proves the fix), have a different agent confirm it; an agent judging its own work tends to approve it.
- An agent that stopped without a reply produced nothing: rerun it or report the gap.
- Ask every agent for one fixed reply shape: status (done, partial, blocked), the files and lines it changed, the commands it ran with their result, and what it is unsure of. When you need the reply as checked JSON, run the agents in a workflow with `schema` (`ph spawn` and `ph fanout` take none).
- Check with commands first (rerun the test or build yourself), then review. A reviewer is a fresh read-only agent given the DoD, the diff and the evidence, never the first agent's conclusion or reasoning.

## Fix loops and limits

- Every fix-and-check loop you run yourself has a limit (the GSD workflows enforce their own, such as `gsd.max_verify_rounds`): at most 3 fix rounds for one problem, and stop at once when the same failure comes back twice. Then report to the owner what failed, what was tried and the last evidence.
- A workflow you start gets `--budget` (`ph evolve-stats` suggests one per workflow); a bigger job is split into stages with their own limits, not one long loop.
- Never get past a failing check by changing the check: an agent does not weaken a test, a fixture or a gate, and does not edit the harness it runs in.

## Actions that cannot be undone

Agents never push, deploy, publish, delete data, rewrite git history (`reset --hard`, force push) or change machine configuration. When the task needs one of these, the main session does it after the owner confirms.

## Waiting for agents

Never wait with your own sleep/grep polling loop. Run `ph fanout --file F --collect DIR` in the foreground: it returns once every reply is collected, and it names an agent that emits nothing for `agent_silent_s`. For agents started without `--collect` (`ph spawn`, `ph send`, `ph fanout`) and for `ph workflow --detach`, follow the `next:` line those commands print: run `ph watch <names>` or `ph watch-run <runId> --quiet` under Monitor, and run `ph watch-agents` under Monitor beside that wait. A stall line offers `ph stop` or a resend; the watcher does neither. When you stop a run before it ends, say why: `ph archive --run <runId> --reason "<why>"`.
