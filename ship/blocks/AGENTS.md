## Checks and cleanup

- Fix the product, not the fixture: when a check fails, find the root cause in the code under test; never weaken a test, a fixture or a gate to make it pass.
- Clean up only what you created: agents, worktrees, temp files and branches of other runs are not yours.

## Planning state

- `.planning/` holds the project's GSD state (PROJECT, REQUIREMENTS, ROADMAP, STATE, phases). Read `.planning/STATE.md` first when resuming work. The GSD flows, `ph gsd` and the kit scripts write it and every other state file (journals, counters, run records); never edit those by hand.
