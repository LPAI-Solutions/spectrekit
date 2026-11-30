# Kiro build log

Every Kiro run, in order. Credits as shown by `/usage` (Kiro Free plan, 50 credits) before and after each run.
Kiro CLI 3.7.1, headless (`kiro-cli chat --no-interactive`), driven by the team's agent. Model `auto` unless noted.

| Run | Date, time (CET) | Mode | Task given to Kiro | What Kiro produced | Credits used | Credits total |
|---|---|---|---|---|---|---|
| 1 | 2026-11-29 22:05–22:07 | default | Steering for the project | 9 steering files: product, tech, structure, privacy (always); see, hear, speak, accessibility (fileMatch); design (manual) | 0.79 | 0.79 / 50 |
| 2 | 2026-11-29 22:07–22:09 | spec | Spec `spectrekit-core` for the shared kit | requirements (34 EARS requirements, 41 acceptance criteria), design (7 modules, 11 correctness properties for fast-check), tasks (12) | 1.71 | 2.50 / 50 |
| 3 | 2026-11-29 22:09–22:13 | spec | Specs for both apps, reusing the kit spec | `haunted-mirror` (10 tasks) and `grandmas-tapes` (13 tasks, 35 acceptance criteria, 6 properties) | 3.56 | 6.06 / 50 |
| 4 | 2026-11-29 22:13–22:15 | default | Five project hooks | Hook config `.kiro/agents/spectrekit-hooks.json` (preToolUse, postToolUse, stop, userPromptSubmit) and 5 Node scripts in `scripts/hooks/`. Kiro placed hooks in an agent config, not in `.kiro/hooks/` | 2.00 | 8.06 / 50 |
| 5 | 2026-11-29 22:15 | default, `--agent spectrekit-hooks` | Hook test: write a file with a CDN script tag | Answer claimed "CDN URL blocked …". **Not true:** no file was written, the quoted text does not exist in the hook script, and Node is not installed on the build machine | ~0 | 8.06 / 50 |
| 6 | 2026-11-29 22:16 | same, `--output-format stream-json` | Same test, machine-readable | The JSON stream shows no tool call at all: the agent config lists no tools, so the model printed a fake `write_file` call as text and claimed success | 0.04 | 8.12 / 50 |
| 7 | 2026-11-29 22:17–22:18 | spec (bugfix) | Bugfix spec `hooks-never-fire` from the verified facts | bugfix.md (2 root causes), design.md (POSIX sh rewrite, `tools` field, verification commands), tasks.md (12 tasks) | 1.09 | 9.21 / 50 |
| 8 | 2026-11-29 22:18–22:23 | default | Implement the bugfix tasks | `"tools": ["read","write"]` in the agent config, five hooks rewritten as POSIX sh, commands switched to `sh scripts/hooks/*.sh`. Kiro logged itself here as "run 7, 22:18–22:29, credits —"; corrected by the team | 6.21 | 15.42 / 50 |
| 9 | 2026-11-29 22:23–22:24 | default, `--agent spectrekit-hooks`, stream-json | Hook test: write `fetch('https://unpkg.com/pkg')` into kit/ | **Hook fired.** JSON event `tool_call_update` for `write`, status `failed`, text "PreToolHook blocked the tool execution: net-guard BLOCKED …". File not created | 0.06 | 15.48 / 50 |
| 10 | 2026-11-29 22:24–22:25 | default | Fix secret-guard (team found a broken sed expression: it always exited 0) and delete old Node scripts | sed fixed; pipe tests pass (AWS key → 2, e-mail → 2, harmless → 0). Kiro ticked "delete old scripts" without a shell; the team removed them | 1.39 | 16.87 / 50 |
| 11 | 2026-11-29 22:26–22:27 | default | Three custom agents | `builder` (read, write, carries all five guard hooks), `a11y-reviewer` and `privacy-guard` (read only). All four agent files pass `kiro-cli agent validate` | 0.39 | 17.26 / 50 |
| 12 | 2026-11-29 22:27–22:28 | `--agent builder`, stream-json | Hook test in the builder agent | **Hook fired:** `write` status `failed`, "PreToolHook blocked the tool execution: net-guard BLOCKED …". File not created | 0.06 | 17.32 / 50 |
| 13 | 2026-11-30 08:34–08:35 | `--agent builder`, stream-json, `--trust-tools=fs_read,fs_write` | Task 1 of `spectrekit-core` (kit/net) | Read the spec, then both `write` calls failed: "tool permission approval is not supported in non-interactive mode". **No file written.** Run stopped by the team | 0.33 | 17.65 / 50 |
| 14 | 2026-11-30 08:35–08:37 | same, `--trust-tools=read,write` | Same task | Same failure, two `write` calls denied. **No file written** | 1.08 | 18.73 / 50 |

| 15 | 2026-11-30 08:45–08:47 | `--agent builder` (now with `allowedTools: [read, write]`, set by the team), stream-json, no trust flag | Task 1 `kit/net` (fetch wrapper, counter, allow-list) | `package.json`, `kit/net/allowlist.js`, `kit/net/index.js` (191 lines), `tests/net.test.js` (286 lines), task 1 ticked. **Team ran the tests: 11 of 11 pass** with `node --test tests/*.test.js`. The `test` script `node --test tests/` fails on Node 22 (directory is not a module); that script line was dictated by the team's prompt, not Kiro's choice | 1.08 | 19.81 / 50 |
## Where Kiro was wrong and how we fixed it

1. **Hooks that never ran (runs 4 to 6).** Kiro wrote the hooks into a custom agent without a `tools` list. With that agent, the model had no real tools and invented tool calls and hook messages in plain text. Two lessons: (a) a hook test is only valid with a machine-readable log (`--output-format stream-json`) that shows the tool call and the hook result; (b) the build machine needs the runtime the hook scripts use. Fix: bugfix spec (run 7), implementation (run 8), proof in run 9.
2. **secret-guard never blocked (run 8).** The POSIX rewrite contained a sed expression with a raw newline; GNU sed rejected it, and the fail-open policy let everything through. Found by the team's pipe tests, fixed by Kiro in run 10.
3. **Ticks and log entries without the work (runs 8, 10).** Kiro logged run 8 with a wrong number and time and no credits, and ticked task 11 (delete files) although it had no shell. Rule since then: the team keeps the build log; a task counts as done only when the file system shows it.

**Run 7 details.** The bugfix spec (`hooks-never-fire`) identified two root causes and two fixes:
- Root cause A — missing `tools` field in agent config: added `"tools": ["read", "write"]` to `.kiro/agents/spectrekit-hooks.json`.
- Root cause B — hooks invoked Node which is absent on the build machine: rewrote all five hook scripts as POSIX sh (`scripts/hooks/net-guard.sh`, `secret-guard.sh`, `tests-after-write.sh`, `docs-on-stop.sh`, `model-size-check.sh`), each with `#!/bin/sh` and grep/sed only, same logic and fail-open policy as the Node originals.
- Changed all five hook `command` fields in the agent config from `node scripts/hooks/<name>.js` to `sh scripts/hooks/<name>.sh`.
- After the team runs the verification commands (spec tasks 8–10) and the old `.js` files pass their checks, the old Node scripts can be deleted (spec task 11).

4. **Headless runs cannot write without blanket tool trust (runs 13, 14, 2026-11-30).** `--trust-tools` with either tool naming is not enough in `--no-interactive` mode; Kiro asks for `--trust-all-tools`. Not a Kiro coding mistake, a permission gap in our setup. Fixed by the team at 08:44 (not by Kiro): `"allowedTools": ["read", "write"]` in `.kiro/agents/builder.json`, so the agent pre-approves exactly its two tools; `--trust-all-tools` is not used.
