# How we used Kiro

> Written by our team with our own AI assistant (not by Kiro) from `docs/kiro-build-log.md`. Numbers as of 4 Dec; run 95 (3 Dec) was the last Kiro run. Changes after it were made by our team with our own AI assistant, outside Kiro, see "After the last Kiro run" and `docs/NOT-BUILT-BY-KIRO.md`.

**Surface:** Kiro CLI 3.7.1, headless (`kiro-cli chat --no-interactive --output-format stream-json`) on a Linux box without a screen. Our own build agent started each run, read the JSON stream and ran the tests itself. Model `auto`.

## In numbers

| | |
|---|---|
| Kiro runs | 95 (12 on 29 Nov, 18 on 30 Nov, 47 on 1 Dec, 15 on 2 Dec, 3 on 3 Dec); runs 63 and 86 did not start (CLI logged out), run 92 did not run (login token expired after about 50 minutes), run 93 changed nothing on purpose (Kiro stopped and reported finding F15), and a team script error sent three prompts twice (logged) |
| Credits | 430.27: 46.45 of the November free plan, 50.00 of the December free plan (reset 1 Dec 01:06), 333.82 of a Kiro Pro plan from 1 Dec 12:31 (1.56 of them wasted by the team's repeated prompts) |
| Steering files | 9 (4 always, 4 by file match, 1 manual) |
| Specs | 6 written by Kiro: landing page (2 Dec), kit, Haunted Mirror, Find by Voice, Grandma's Tapes (cancelled later), one bugfix spec |
| Tasks done | landing page 10 of 10, kit 16 of 17, Haunted Mirror 13 of 14, Find by Voice 17 of 22 (later tasks came from the team's browser findings, the review and the voice measurements). The open ones are built and their tests are green, but each still has a step for the team with a real browser or a real person (a real cup, a real voice, the change-over from an old copy, F16); a task is ticked only after that step |
| Tests | 1299, all green in 10 runs in a row; 78 of them are fast-check properties. 1247 were there after run 95, 52 came with the later changes made outside Kiro |
| Hooks | 5 (2 that block, 1 that adds the model size table to each prompt, 2 that remind a human) |
| Custom agents | 4: `builder`, `a11y-reviewer`, `privacy-guard`, `spectrekit-hooks` |
| Kiro's mistakes found and logged | 6 kinds, all fixed (see the build log) |
| Bugs the team found in Chrome | 16 (F1–F16, `docs/browser-check-haunted-mirror-2026-12-01.md`): F1–F4 and F7–F9 fixed by Kiro runs 44–46 and confirmed in the browser, F10 (no offline use) fixed by runs 67–68 and confirmed; F5, F6 are documentation and harmless; F11 (the page counter counted a file served from the offline cache) fixed by run 69 and confirmed; F12 (first Describe on a first visit could time out: the detection loop stopped in a covered window) fixed by run 75 and confirmed in the browser (5 of 5 first visits). Later checks found F13–F16 on offline use (`docs/browser-check-haunted-mirror-2026-12-01.md`): F13 and F15 fixed by runs 94–95 and confirmed, F14 fixed, F16 (change-over from a copy older than 3 Dec) still open and described in the README. The team's first guess for F12 was wrong (run 70); the measurement found the real cause |

Credits by phase: setup with steering, specs, hooks and agents 17.32; two failed runs without write permission 1.41; kit tasks 1 to 8 including all fixes and the model switch 27.72.

## Spec-driven development

Until run 95, all product code came from Kiro runs, spec first, with no vibe coding. Kiro wrote the steering first, then a spec for the kit (34 requirements in EARS notation, 41 acceptance criteria, 11 correctness properties, 12 tasks), then one spec per app. A build run usually got one task, or one finding from our checks to fix.

What worked: the specs made each run small and checkable. The prompt was often just "task 5, here are the measured facts". When our measurements changed the plan (the first detector was too slow and a fast one had the wrong licence), Kiro changed spec, steering and code in one run (run 27, 4.12 credits) and the tests stayed green.

What did not: the spec had a wording bug ("To your center.", "A apple."). Kiro built it exactly as written. We found it in review and Kiro fixed the spec and the code together (runs 22 to 24).

## Property-based testing

Each of the 35 numbered correctness properties in the specs of the kit and the two apps has a fast-check test. Kiro wrote the product code right almost every time. The tests were weaker: two property tests used float bounds that fast-check rejects (run 17), the first fix put the bound on the wrong side of 0.4 (run 18), and one new property was flaky because a regex had no word boundary (run 23). Our rule since then: every new property test runs 20 times before we accept it.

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

## What green tests did not catch

All tests were green when we found these. Each one came from looking at the running apps or reading the code with fresh eyes, and each fix went back through Kiro with the measurement in the prompt.

- **The camera frames never reached the detector (F1).** Tests stubbed the pipeline. Found in Chrome on day 2; fixed by Kiro run 44.
- **Detail mode could never finish.** The Detail button downloaded the Florence-2 model, but no code path ever asked it for a description; the tests faked the event the kit never sent. A separate read-only review agent found it; Kiro run 73 wired it and replaced the fake-event tests with a test through the real loop.
- **The first Describe on a first visit sometimes timed out (F12).** Our first guess (two downloads competing) was wrong, and Kiro built a fix for the wrong cause (run 70). Logging every event in the browser showed the camera and the model were fine, but the detection loop was driven by `requestAnimationFrame`, which Chrome pauses in a covered window. Run 75 moved it to a timer. A blind user may well have the window covered or the screen dark, so this mattered.
- **Speech recognition of single words.** 6 of 20 object names were understood when read alone, 10 of 20 came back empty. The same speaker read 20 short sentences ("find my cup"): 13 of 20. Kiro run 72 changed the app to ask for a sentence, to ask again once, and to offer a list of the 80 objects for screen-reader users, with the real transcripts as test cases.

## After the last Kiro run (by our team with our own AI assistant, outside Kiro, 3 and 4 Dec)

When the team tried the laptop version, Find by Voice did not understand clear sentences and the object list seemed dead. Our own AI assistant looked for the cause and changed the code; Kiro did not write any of this.

- **Speech model.** Moonshine tiny returned empty text for clear, loud sentences (5 of 10 recorded sentences; we reproduced it on our Linux computer, the cause on the laptop itself is not proven). Whisper tiny.en, until then the fallback, understood 8 of 10. On 60 sentences spoken by three synthetic voices it was 54 against 40 for Moonshine. So the two changed places. This differs from REQ-16 in the kit spec.
- **Object list.** A choice made while the app was listening or searching was dropped without a word. It now switches the search. Pressing Enter before choosing anything searched for "aeroplane", the first entry; now the app says how to choose.
- **Spoken cues.** The prompt ends with "Start now.", the app says "One moment." while it works, and "I heard nothing. Check the microphone, or choose the object from the list." when there was only silence.
- **Left and right on laptops.** The kit treated a camera that reports no direction as pointing away from the user (Kiro run 26; the reason given in the code, "most laptop webcams point away from the user", is wrong, and we did not notice it in review). A person from the team held a bottle in the left hand and the app said "to your right". Now `kit/see/facing.js` holds one rule for the voice, the guiding sound and both apps, and both apps have a checkbox, "Camera faces me". One existing test had the same wrong assumption in it, and one test helper relied on it; both were changed.
- **A wider middle.** "In front of you" was the middle fifth of the picture (0.4 to 0.6, REQ-6). The same person held an object in the middle and heard "right". It is now the middle third, for both apps. The final tone of the guiding sound keeps its narrower limit, because it leads to the exact middle; a property test checks that it never sounds while the spoken side is left or right.
- **Directions that came too late.** The same person moved an apple from hand to hand and to the middle, and the announcements did not match where it was. In the code, up to two sentences waited in the speech queue and were spoken even when the side had changed, and one picture was enough for a new side. Now a side counts after two pictures in a row, a newer direction replaces the waiting ones, and "Right in front of you." comes only when the side is the middle. A sentence that is already playing is not cut off. We also found that a late event of a cancelled sentence could let others pass the queue, and fixed it. One delay remains: while the app checks whether you said "stop", no picture is processed (about 1.7 s each time on our Linux computer). With `?diag=1` in the address, Find by Voice shows a line with what it sees and what it said last.
- **Shorter from the second Find on.** After the long question has been said to its end once, the app asks "What are you looking for? Start now." until the page is reloaded. "Loading the vision model." comes only on the first load, or when a later load takes longer than three seconds. By calculation this saves about 7 seconds per search; nothing changed in the microphone, the listening time, the speech model or the object detection.

The tests for new behaviour fail on the code before the change and pass after it; the tests for the failure cases of the shorter question were checked against deliberately broken code. On 4 Dec one person from the team tried the app on the laptop with the real camera, twice, before the question was shortened: the app spoke and recognised the object, said the wrong side, and the person found it quite slow. After the changes to the directions, the same person held an object in the middle, on the right and on the left, in two searches, and the app said the side correctly, with the camera pointing at the person. Later on 4 Dec, while the video was recorded, one person from the team tried the laptop turned to the room: with "Camera faces me" still on, the app said the wrong side, as it must in that position; with it off, the app said the side of a cup correctly in two searches, once on the left and once on the right. Between them the app did not understand one sentence and asked again. On 4 Dec, in a test by one person with the built-in camera of a laptop, Find by Voice did not find a small object (an apple) from about 1.5 metres away. These are a few runs by one person, not a test result.

## What we would tell another team

1. Read the JSON log, not the summary. A summary can say "done" when nothing was written.
2. Run the tests yourself after each run, many times for new property tests.
3. Log every run with its credits. That log is this report.
4. Check the running app, not only the tests. Measure before you fix: our first guess for F12 was wrong.
