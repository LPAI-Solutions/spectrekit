# How we used Kiro

> Draft, written by the team (not by Kiro) from `docs/kiro-build-log.md`. Numbers as of 2026-11-30 22:30 CET, after run 30. To update after the last run.

**Surface:** Kiro CLI 3.7.1, headless (`kiro-cli chat --no-interactive --output-format stream-json`) on a Linux box without a screen. Our own build agent started each run, read the JSON stream and ran the tests itself. Model `auto`.

## In numbers

| | |
|---|---|
| Kiro runs | 75 (12 on 29 Nov, 18 on 30 Nov, 45 on 1 Dec); run 63 did not start (CLI logged out), and a team script error sent three prompts twice (logged) |
| Credits | 262.53: 46.45 of the November free plan, 50.00 of the December free plan (reset 1 Dec 01:06), 166.08 of a Kiro Pro plan from 1 Dec 12:31 (1.56 of them wasted by the team's repeated prompts) |
| Steering files | 9 (4 always, 4 by file match, 1 manual) |
| Specs | 5 written by Kiro: kit, Haunted Mirror, Find by Voice (not built yet), Grandma's Tapes (cancelled later), one bugfix spec |
| Tasks done | kit 15 of 15, Haunted Mirror 13 of 13, Find by Voice 15 of 15 (later tasks came from the team's browser findings F10–F12, the review and the voice measurements); each ticked only after the team ran the tests |
| Tests | 816, all green in 10 runs in a row; 60 of them are fast-check properties |
| Hooks | 5 (2 that block, 3 that remind) |
| Custom agents | 4: `builder`, `a11y-reviewer`, `privacy-guard`, `spectrekit-hooks` |
| Kiro's mistakes found and logged | 6 kinds, all fixed (see the build log) |
| Bugs the team found in Chrome | 12 (F1–F12, `docs/browser-check-haunted-mirror-2026-12-01.md`): F1–F4 and F7–F9 fixed by Kiro runs 44–46 and confirmed in the browser, F10 (no offline use) fixed by runs 67–68 and confirmed; F5, F6 are documentation and harmless; F11 (the page counter counted a file served from the offline cache) fixed by run 69 and confirmed; F12 (first Describe on a first visit could time out: the detection loop stopped in a covered window) fixed by run 75, browser re-check pending. The team's first guess for F12 was wrong (run 70); the measurement found the real cause |

Credits by phase: setup with steering, specs, hooks and agents 17.32; two failed runs without write permission 1.41; kit tasks 1 to 8 including all fixes and the model switch 27.72.

## Spec-driven development

We did no vibe coding for the product code. Kiro wrote the steering first, then a spec for the kit (34 requirements in EARS notation, 41 acceptance criteria, 11 correctness properties, 12 tasks), then one spec per app. Every build run got exactly one task.

What worked: the specs made each run small and checkable. The prompt was often just "task 5, here are the measured facts". When our measurements changed the plan (the first detector was too slow and a fast one had the wrong licence), Kiro changed spec, steering and code in one run (run 27, 4.12 credits) and the tests stayed green.

What did not: the spec had a wording bug ("To your center.", "A apple."). Kiro built it exactly as written. We found it in review and Kiro fixed the spec and the code together (runs 22 to 24).

## Property-based testing

Every spec property became a fast-check test in the same run as the code. Kiro wrote the product code right almost every time. The tests were weaker: two property tests used float bounds that fast-check rejects (run 17), the first fix put the bound on the wrong side of 0.4 (run 18), and one new property was flaky because a regex had no word boundary (run 23). Our rule since then: every new property test runs 20 times before we accept it.

## Hooks

Kiro wrote five hooks as POSIX shell scripts:

- `net-guard` blocks any write that puts a third-party URL into the kit or the apps.
- `secret-guard` blocks any write that contains a key or an e-mail address.
- `model-size-check` adds the model budget table to every prompt.
- `tests-after-write` and `docs-on-stop` remind a human to run the tests and update the docs.

We proved the blocking hooks with the machine-readable log: the write call shows `failed` and the hook message, and the file is not there (runs 9, 12, 21). We also found a limit. In Kiro CLI the output of postToolUse and stop hooks does not reach the model, so the two reminders only help a human. That is why our agent runs the tests itself after every run.

Kiro's first hooks never ran (runs 4 to 6). The agent config had no tools, so the model printed a fake tool call and claimed the hook had fired. Kiro then wrote a bugfix spec for its own mistake (run 7) and fixed it (run 8).

## Steering

Nine steering files. The ones that did the most: `privacy.md` (no network after model load, nothing stored), which Kiro followed in every module, and `see.md`, which carries the measured model facts so the build runs did not guess.

## Custom agents and the CLI

`builder` may only read and write files, and it carries all five hooks. In headless mode Kiro cannot ask for permission, and the `--trust-tools` flag was not enough (runs 13 and 14). We did not use `--trust-all-tools`. Instead the team pre-approved exactly the two tools in the agent file (`allowedTools`).

## MCP and Powers

Not used. The kit has no server and needs no outside data, so we kept the build offline as well.

## What we would tell another team

1. Read the JSON log, not the summary. A summary can say "done" when nothing was written.
2. Run the tests yourself after each run, many times for new property tests.
3. Log every run with its credits. That log is this report.
