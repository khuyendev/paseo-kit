# ph: run reports and the hand-edit log

- Every ended run appends one line to `_workspace/harness-metrics.jsonl`, which pruning keeps. `ph evolve-stats
  [--agent A] [--workflow N] [--since YYYY-MM-DD]` prints it per agent version (agent, role-text hash, model,
  effort) and per workflow, with a suggested `--budget` (4 x the median output tokens of a run), then every project
  skill with the times the model invoked it (`_workspace/skill-usage.jsonl`); `--import [--runs-dir D]` first adds ended
  runs that are not in it yet. `harness-evolve`
  reads it (harness skill, `references/kit-adapter.md` section 11).
- `ph review-stats [--phase NN]` reports how the gsd-execute code review performed, from the phases'
  `review/*.json` records: findings by severity and gate status, verifier verdicts of gated findings, confirmed
  findings resolved at the resolution check, likelihood against findings judged real or false, and the later fate of
  non-blocking findings. Record that fate when a deferred finding is settled: `ph review-stats outcome PLAN:FINDING
  fixed|not-hold|duplicate|wont-fix [--note T]` (`_workspace/review-outcomes.jsonl`; the ids of `deferred.md`). A fate
  binds to that finding's content (id, file, line, class, description, trigger), so a rerun that reuses the id for
  another defect does not inherit it. When PLAN:FINDING names different findings in several records, the fate goes to
  the newest record's finding and the output says so. Outcome lines without that fingerprint (written before) are
  reported as not applied.
  `--stage checker|plan|code [--runs-dir D]` reports one review stage instead: findings by fate (from the
  phases' `prereview/*.json` records for the pre-code stages), confirmed findings, review and fix cost from the run
  journals with the cost per confirmed finding, and escapes (confirmed code findings tagged plan-catchable and the plan-
  defect halts, red gates and fix calls of execute; for code, non-blocking findings later recorded fixed).
  The default report also counts the hand fixes logged with `ph gsd hand-edit record` (kit feedback 68) per cause category and phase and prints a category (not `other`) logged twice as `kit defect candidate`. `ph gsd hand-edit scan <phase>` lists what changed outside the flow since the last record (plans, artifacts, transferred owned files; never what the flow made: a generator output, a fixer's edit a flow commit holds, a file a run of the phase wrote, listed as `flowMade`), `record <phase> <HE-n|plan:<id>|file> --category contract-drift|wrong-api|owns-reach|test-fixture|other --note <one line, at most 300 characters> [--amend]` logs the cause (`--amend` replaces the note of a record already logged and keeps the previous notes on `history`) (also for a hand fix no scan saw), `list <phase>` shows the log. `record` warns when the file's plan is already committed: the next execute run commits that file as the plan's follow-up before any agent, unless a plan that is not committed also owns it, in which case the warning names `ph gsd hand-edit.attach <phase> <HE-n|file> --plan <id>` (the plan must not be committed; its commit then takes the file). `ph gsd revisions record <phase> plans` without `--settings` keeps the settings digest of the key's earlier record, so hand-recorded plans are kept by the next gsd-plan run; it warns when no digest exists.
