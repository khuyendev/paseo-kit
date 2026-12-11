# ph: workflow log lines and the watchdog

Log lines (`log.txt`, the lines `ph watch-run` follows). `ph watch-run RUNID` prints only the `log`, `phase` and
`workflow` lines and the `agent done ... null` lines; `ph watch-run RUNID --all` prints every line below. `--quiet` prints
only the line that ends the watch. With several
run ids each line starts with `[<last 4 characters of the run id>] `. Filter with `--line-buffered` so the pipe does
not hold lines back, and match both forms: `ph watch-run RUNID --all | grep --line-buffered -E '(^|\] )(phase |agent (start|done) )'`.

| line | meaning |
| --- | --- |
| `workflow start <runId> <runDir>` | run started |
| `phase <title>` | the script called `phase()` |
| `log <message>` | the script's `log()`; also `log warning: ...`, `log nested workflow <path>`, `log watchdog: ...` |
| `agent start #<n> <label> <id8> <model>` | a call created its agent |
| `agent prompt #<n> <label> <chars> chars` | the first prompt of a call, and how long it is (kit feedback 117) |
| `agent done #<n> <label> ok\|null (<reason>) tokens=<n> cost=<usd\|?> <s>s` | a call finished |
| `agent cached #<n> <label>` | a resumed run reused a recorded result |
| `shell start #<n> <command>` / `shell done #<n> code=<c> <s>s` | a `shell()` call |
| `workflow done <runId>: ...` / `workflow failed <runId>: ...` / `workflow paused <runId>: ...` | the run ended (paused: stopped at a wave boundary by `ph workflow stop` or the script's own args; the `next:` line after it says how to continue) |
| `workflow failed <runId>: runner exited with code <n> ...` / `uncaught error: ...` / `signal <SIG>` | the runner ended by itself with the run still running; its reason is also in run.json `error` |
| `` next: resume with `ph workflow --resume <runId> --detach`; ... `` | printed after a failed or interrupted run; resume it with that command (the journal keeps the agents that finished) |

Watchdog of workflow agents (config keys, shipped values; 0 disables a limit, `watchdog_enabled: false` arms no steering).
Time counts model time since the last prompt, tool time excluded. Teammates get no automatic stop. Silence
(`agent_silent_s`) is only a report: it does not nudge, interrupt, stop or archive, including for spawn and fanout.

| key | shipped | effect |
| --- | --- | --- |
| `agent_nudge_s` | 2700 | one steering message after this much model time |
| `agent_stop_s` | 5400 | the agent is stopped and the call returns `null` |
| `agent_tool_stuck_s` | 900 | a tool call open this long is interrupted once with a retry message |
| `agent_file_tool_stuck_s` | 180 | the same for the file tools |
| `agent_silent_s` | 300 | no stream event for this long is a stall line (workflow log, `ph fanout --collect`, `ph watch-agents`); not a stop |
| `watchdog_repeat_calls` | 3 | identical tool calls since the last prompt (not necessarily in a row; a write resets the count) before a loop warning |
| `watchdog_same_file_reads` | 6 | reads of one file before a reread warning |
| `watchdog_reads_without_write` | 40 | reads without a write before a piecemeal warning |
