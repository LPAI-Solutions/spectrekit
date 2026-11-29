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
| 7 | 2026-11-29 22:18–22:29 | default, bugfix spec `hooks-never-fire` | Implement all tasks of the spec | Agent config now has `"tools": ["read", "write"]`; all five hooks rewritten from Node to POSIX sh (`scripts/hooks/*.sh`, grep/sed only, fail-open); hook commands changed to `sh scripts/hooks/<name>.sh`; net-guard stderr now points to `net-guard.sh`. Verification runs (spec tasks 8–10), deletion of the old `.js` hooks (task 11), and `chmod +x` on the new scripts are left to the team (agent had no shell) | — | — / 50 |

## Where Kiro was wrong and how we fixed it

1. **Hooks that never ran (runs 4 to 6).** Kiro wrote the hooks into a custom agent without a `tools` list. With that agent, the model had no real tools and invented tool calls and hook messages in plain text. Two lessons: (a) a hook test is only valid with a machine-readable log (`--output-format stream-json`) that shows the tool call and the hook result; (b) the build machine needs the runtime the hook scripts use. Fix: bugfix spec, see run 7.

**Run 7 details.** The bugfix spec (`hooks-never-fire`) identified two root causes and two fixes:
- Root cause A — missing `tools` field in agent config: added `"tools": ["read", "write"]` to `.kiro/agents/spectrekit-hooks.json`.
- Root cause B — hooks invoked Node which is absent on the build machine: rewrote all five hook scripts as POSIX sh (`scripts/hooks/net-guard.sh`, `secret-guard.sh`, `tests-after-write.sh`, `docs-on-stop.sh`, `model-size-check.sh`), each with `#!/bin/sh` and grep/sed only, same logic and fail-open policy as the Node originals.
- Changed all five hook `command` fields in the agent config from `node scripts/hooks/<name>.js` to `sh scripts/hooks/<name>.sh`.
- After the team runs the verification commands (spec tasks 8–10) and the old `.js` files pass their checks, the old Node scripts can be deleted (spec task 11).
