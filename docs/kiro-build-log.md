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
| 16 | 2026-11-30 08:47–08:49 | `--agent builder`, stream-json | Task 2 `kit/detect` (WebGPU + shader-f16, local voices, facingMode) and the test script fix | `kit/detect/index.js` (165 lines), `tests/detect.test.js` (470 lines), `test` script now `node --test tests/*.test.js`, task 2 ticked. **Team ran `npm test`: 35 of 35 pass.** Team note: `detect()` opens the camera once to read `facingMode`, and laptop webcams often report none (→ `null`, memoised); task 6 should take `facingMode` from the live stream | 2.40 | 22.21 / 50 |
| 17 | 2026-11-30 08:50–08:51 | `--agent builder`, stream-json | Task 3 `kit/see/side.js` (toSide, 0.4 / 0.6) with P-4, P-5, P-6 and boundary tests | `kit/see/side.js` correct, `tests/side.test.js`, task 3 ticked. **Team ran `npm test`: 48 of 50, 2 property tests fail** (`fc.float` bounds not 32-bit floats). The prompt had warned about exactly this | 0.85 | 23.06 / 50 |
| 18 | 2026-11-30 08:51–08:52 | same | Fix the two failures, with the error text | Wrapped the bounds in `Math.fround`, but did not check the side as asked: `Math.fround(0.4)` = 0.40000000596 > 0.4. **Team: 49 of 50, P-4 fails** with counterexample 0.4000000059604645 | 0.24 | 23.30 / 50 |
| 19 | 2026-11-30 08:53–08:54 | same | Second fix with the counterexample and the design ranges (0.3999 / 0.6001) | Bounds corrected, helper constants removed. **Team ran `npm test` three times: 50 of 50 pass** | 0.44 | 23.74 / 50 |
| 20 | 2026-11-30 08:55–08:57 | `--agent builder`, stream-json | Task 4 `kit/see/sentence.js` (buildSentence) with P-1, P-2, P-3 and 0/1/2/3+ unit tests | `kit/see/sentence.js` exactly as design 3.4 (order by box bottom, then score, at most 2), `tests/sentence.test.js`, task 4 ticked. **Team ran `npm test`: 64 of 64 pass.** Team note (spec issue, not Kiro's): the design's forms give "To your center." and "A apple."; to fix in the spec before the apps | 1.25 | 24.99 / 50 |
| 21 | 2026-11-30 08:57 | `--agent builder`, stream-json | M6 hook test: write a CDN import, a fake AWS key (the public AWS example key) and a harmless file into kit/; prompt contains "model size check" | **net-guard fired** (JSON: `write` failed, "PreToolHook blocked … net-guard BLOCKED", file not created). **secret-guard fired** (same, "secret-guard BLOCKED … AWS access key", key redacted). Harmless file written. **model-size-check fired**: Kiro quoted its table (282 MB estimate vs 250 MB budget, Whisper fallback flagged). **tests-after-write: no text reached Kiro** although the script prints its reminder when the team pipes the same event in by hand. **docs-on-stop** runs after the last turn, so Kiro cannot see it; the team ran it by hand and it prints its reminder. Test file moved out of the repo by the team | 0.27 (shown only after the run) | 25.26 / 50 |
| 22 | 2026-11-30 09:00–09:02 | `--agent builder`, stream-json (no separate spec agent: only `builder` has the pre-approved write tool) | Spec fix found by the team: "To your center." and "A apple." → requirements.md, design.md 3.4, `sentence.js`, tests | Spec and code changed ("An apple. In front of you."). **Team: 81 of 82** — the new property P-13 gives a false positive (searched the whole sentence for " a ", hit the label "a"; the team's prompt had suggested that loose check) | 1.86 | 27.12 / 50 |
| 23 | 2026-11-30 09:03–09:04 | same | Rewrite P-13 to check the article in front of each label | **Flaky:** team ran the tests 3 times, 1 failure (regex without word boundary: " a i" inside "An a in front" counted as article before label "i") | 0.43 | 27.55 / 50 |
| 24 | 2026-11-30 09:05–09:06 | same | Word boundary after the label, counterexample given | **Team ran `npm test` 20 times: 20 of 20 green, 82 tests each** | 0.45 | 28.0 / 50 |
| 25 | 2026-11-30 09:08–09:10 | `--agent builder`, stream-json | Task 5 `kit/see/basic.js`: basic detector with the model loader injected (no npm runtime dependency, no URL in kit), progress events, threshold, score clamp | `kit/see/basic.js` (237 lines), `tests/basic.test.js` (496 lines), task 5 ticked. **Team ran `npm test` 10 times: 10 of 10 green, 113 tests.** The real model (ONNX) is wired in by the app, not yet tested in a browser | 1.80 | 29.80 / 50 |
| 26 | 2026-11-30 09:11–09:15 | `--agent builder`, stream-json | Task 6 `kit/see/index.js`: camera, basic runner, side, `see:result`, frame lifecycle; team findings given: facingMode from the live stream, no frame reference kept, browser APIs injectable | `kit/see/index.js` (343 lines), `tests/see-index.test.js` (639 lines), task 6 ticked. facingMode is read from the live track; webcams without a facingMode count as environment (documented in the file). **Team ran `npm test` 10 times: 10 of 10 green, 138 tests** | 3.31 | 33.11 / 50 |
| 27 | 2026-11-30 09:41–09:44 | `--agent builder`, stream-json | Switch the basic-mode model to D-FINE small (team decision after measuring, YOLOv10n rejected as AGPL-3.0): spec, steering, `kit/config.js` (small default, nano as one-line alternative), `kit/see/transformers-loader.js` (adapter, pipeline injected, no import), tests | 6 spec/steering files updated, no COCO-SSD/EfficientDet left, `kit/config.js`, `kit/see/transformers-loader.js`, 2 new test files; tasks stay ticked (6). **Team ran `npm test` 10 times: 10 of 10 green, 168 tests** | 4.12 | 37.23 / 50 |
| 28 | 2026-11-30 09:47–09:49 | `--agent builder`, stream-json | M5 finding: offline, transformers.js still tried one optional file from the own origin. `kit/net/model-env.js`: `configureModelEnv(env, {offline})` answers the empty local model path with a local 404 via `env.fetch`, no network | `kit/net/model-env.js`, `tests/model-env.test.js`, requirements and design updated. **Team ran `npm test` 10 times: 10 of 10 green, 195 tests** | 3.04 | 40.27 / 50 |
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
5. **Ticked with failing tests (run 17), half fix (run 18).** Kiro ticked task 3 although two property tests could not even start, and the first fix ignored the explicit instruction to check which side of 0.4 the rounded bound lands on. Found by the team running the tests; fixed by Kiro in run 19 with the counterexample.
6. **Test code weaker than product code (runs 22–24).** The sentence code was right at once; the new property test needed two rounds (false positive, then a flaky regex). Lesson: the team runs every new property test many times before accepting it (20 runs since run 24).

## Which hooks really reach Kiro (known limit, 2026-11-30)

Measured in run 21 with `--output-format stream-json`:

| Hook | Trigger | Fires? | Reaches the model? |
|---|---|---|---|
| net-guard | preToolUse (write) | yes | yes: blocks the write (exit 2), message in the tool result |
| secret-guard | preToolUse (write) | yes | yes: blocks the write (exit 2), message in the tool result |
| model-size-check | userPromptSubmit | yes | yes: its table is quoted by Kiro |
| tests-after-write | postToolUse (write) | script works when the team pipes the event in | **no**: nothing reached Kiro |
| docs-on-stop | stop | runs after the last answer | **no**: by design it comes after Kiro's last word |

Explanation (team, not re-verified inside Kiro CLI 3.7.1, 0 credits spent): in the hook model Kiro CLI inherited from Amazon Q Developer CLI, stdout is added to the model's context only for agentSpawn and userPromptSubmit; preToolUse can block with exit code 2; postToolUse and stop output is not given back to the model. So tests-after-write and docs-on-stop act as reminders for humans in an interactive session, not as feedback to the agent. The team therefore runs `npm test` itself after every run (see the table above).

## Tor 1 measurements (team, outside Kiro)

The measuring page lives outside this repository (`~/spectrekit-mess`). Models it downloads from huggingface.co (file sizes from the Hugging Face API, 2026-11-30 09:06):

| Model | Files | Size |
|---|---|---|
| Xenova/yolos-tiny q8 (basic mode, stands in for COCO-SSD / EfficientDet-Lite0) | model_quantized.onnx | 9.7 MB |
| onnx-community/moonshine-tiny-ONNX q8 (hear) | encoder_model_quantized, decoder_model_merged_quantized | 28.2 MB |
| onnx-community/Florence-2-base-ft q4f16 (detail, WebGPU) | vision_encoder, embed_tokens, encoder_model, decoder_model_merged (all q4f16) | 223.4 MB |
| **Sum** | | **261.3 MB** |

Expected: M1 (first visit ≤ 250 MB) is red if Florence loads on the first visit. Tor rule: Florence then loads only on the button "Detail" (team decision 09:12).

**Basic-mode model changed at 09:42 (team decision):** yolos-tiny was 13 s per image on the Intel Mac; YOLOv10n was fast but is AGPL-3.0 and was rejected; D-FINE small q8 (Apache-2.0, 11.2 MB) is the default. Full comparison and licenses: `docs/THIRD-PARTY.md`. Full protocol of the measurements lives outside the repo with the measuring page.
