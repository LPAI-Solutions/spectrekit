# Browser check: Haunted Mirror after tasks 1–5 (2026-12-01)

> Team work, not Kiro. No Kiro run, no credit. Nothing in the code Kiro built was changed; the findings below are input for later Kiro runs.

## Setup

- Chrome 158 on an Intel MacBook Pro (Core i5, 8 GB), fresh profile, driven over the Chrome DevTools Protocol.
- **Fake camera** (`--use-fake-device-for-media-stream`, Chrome's moving test pattern). A real camera and real objects were **not** checked.
- Served by a plain static server from a copy of `apps/` and `kit/` at commit `25847ef`, outside the repository.
- Variant A: exactly as in the repository.
- Variant B: as A, plus the team's copy of transformers.js and the ONNX WASM files at the paths `main.js` expects (`vendor/transformers.js/transformers.module.js`, `onnx-wasm/`). These are not in the repository yet.

## What works

| Check | Result |
|---|---|
| Page opens, title and heading "Haunted Mirror" | yes |
| Safety text visible before the camera starts | yes, exact wording |
| Focus on Describe after load | yes |
| Mode badge | "Basic mode: names 80 common objects and their side." |
| Network counter before Describe | "Since load: 0 requests" |
| Detail button hidden without a decision | yes |
| Enter on Describe opens the camera (fake device) and shows the preview | yes (variant B) |
| Model download on Describe (variant B) | 7 requests, 38.1 MB, matches the Tor 1 figure of 38.7 MB |
| Missing transformers.js (variant A) | the result region says "The vision model failed to load. Please reload the page." |

## Findings for later Kiro runs

| # | File, line | What happens | Error text |
|---|---|---|---|
| F1 | `kit/see/index.js:184` → `kit/see/transformers-loader.js:209` | The see loop passes the `<video>` element straight to the transformers.js object-detection pipeline. The pipeline does not accept it, so **every frame fails and the app never says anything.** It needs a frame it can read (for example draw the video to a canvas and pass `RawImage.fromCanvas(...)`, or an ImageData converted to RawImage). Node tests did not catch it because they stub the pipeline. | `see/index.js: runBasic error — Error: Unsupported input type: object at t.read (transformers.module.js) … at Object.detect (kit/see/transformers-loader.js:209:28)` |
| F2 | `kit/see/index.js:188–193` | After a failing frame the loop retries at once with no limit or back-off: **2,465 errors in 45 seconds**, and no message reaches the user. The result region stays empty, Describe stays disabled. Spec rule (screen-reader test path step 5): never wait in silence for more than 10 seconds. | same as F1, repeated |
| F3 | `apps/haunted-mirror/main.js` (Describe cycle) | After an error (variant A: model failed) or while the loop hangs (variant B) the Describe button stays `disabled` and the **focus is lost** (`document.activeElement` is the body). A keyboard or screen-reader user cannot retry without reloading. | none (state check) |
| F4 | `apps/haunted-mirror/main.js:50` and `:70` | The app expects `vendor/transformers.js/transformers.module.js` and `onnx-wasm/` at the repository root. Neither exists; the comment says "dropped in by the release packaging", which is not specified anywhere. Needs a task (or a documented team step) that puts the self-hosted copies there, with their licence in `docs/THIRD-PARTY.md`. | `404 … /vendor/transformers.js/transformers.module.js` |
| F5 | `kit/net` counter / allow-list | Model files are fetched from `huggingface.co` and then redirected to `us.aws.cdn.hf.co`. The counter lists only `huggingface.co` (the redirect is inside one fetch). Not a privacy leak (downloads only, nothing sent), but the README and THIRD-PARTY text should name the CDN host too. | `HOSTS contacted: localhost, huggingface.co, us.aws.cdn.hf.co` |
| F6 | transformers.js | One harmless 404 for `dfine_s_coco-ONNX/.../tokenizer_config.json` (the library probes for it); it is counted as a request. | `HTTP 404 … tokenizer_config.json` |

## Not checked

Real camera, real objects, spoken output, screen readers, offline reload, Detail mode, Safari.

Screenshot (variant B, 45 s after Describe): kept by the team, not in the repository.

## Re-check after Kiro run 44 (fix of F1), 09:55–10:00

Same setup, variant B, commit `cfa43cf`. Team work, no Kiro run, no code changed.

| Fake camera | Result |
|---|---|
| Chrome's test pattern | no error any more; detection runs about once per second; result region stays empty (nothing to recognise) |
| MJPEG file (`--use-file-for-fake-video-capture`) | Chrome on the Mac showed only green frames; detection correctly found nothing. Not usable as a test input on this Mac |
| Y4M file made from the team's street test picture (cars, bicycles, people) | **yes: the result region shows "A bicycle to your right and a person to your right."** Raw detections include two cars (scores 0.96 and 0.98), so the model really works on the frames; the sentence names the two lowest boxes in the picture (closest, as specified) |

- F1 is fixed in the browser. No more "Unsupported input type"; Describe is enabled again after the cycle.
- New finding **F7**: with nothing recognised (test pattern, green frames) the result region stays empty and nothing is said. The screen-reader test path (Haunted Mirror step 8) expects a clear "nothing recognised" message.
- Still open: F2 (no back-off; less visible now that frames succeed), F3, F4, F5, F6. Chrome also warns that the frame canvas should be created with `willReadFrequently: true` (speed only).
- Not checked: spoken output (the app voice), a real camera, screen readers, Safari.

Screenshot: kept by the team, not in the repository (the street picture in the preview; not for the submission material).

## Re-check after Kiro run 45 (F2, F3, F4, F7), 12:38–12:42

Team work, no Kiro run, no code changed. Served from a copy of `apps/`, `kit/` and the output of `npm run vendor` (no team extras any more: this checks F4). Same Mac and Chrome.

| Case | Result |
|---|---|
| Street video as fake camera | model loads from the repository's own vendor copy (7 requests, 38.1 MB); detections arrive (cars 0.97). **But the first Describe ends with "Nothing came back from the camera. Please press Describe to try again."**: the new 10 s limit runs out while the model is still downloading on first use (about 20 s here). → **F8** |
| Chrome's test pattern | "A kite. In front of you." (one false detection at 0.58 on the moving pattern). Describe is enabled again afterwards, **but the focus is on the page body, not on Describe** (Kiro's own report of run 45 warned about this). → **F9** |
| No vendor files (`npm run vendor` not run) | "The vision model failed to load. Please reload the page."; **Describe stays enabled and keeps the focus (F3 fixed for this path)**; no requests to other hosts |

- F4 fixed: `npm run vendor` puts transformers.js and the ONNX WASM files where `main.js` expects them; the app runs without anything else.
- F2 and F7: covered by Kiro's new tests; not provoked in the browser in this round (F7 needs a frame with zero detections in the first cycle).
- **Mistake in this check (team):** speech output was not muted in the test browser, so the app spoke aloud on the Mac. From now on the test driver replaces `speechSynthesis` before the page loads and only logs what would be spoken.
- **F8** (`apps/haunted-mirror/main.js`, Describe cycle): the 10 s timeout must not start before the model is ready; during the first download the app should say that it is loading (and repeat progress at most every 10 s) instead of reporting a camera problem.
- **F9** (`apps/haunted-mirror/main.js` / `ui.js`): after a normal result Describe is disabled and re-enabled, and the focus is lost. Focus must stay on (or return to) Describe after every cycle.

## Re-check after Kiro runs 46–52 (F8, F9; tasks 6–10), 13:46–13:55

Team work, no Kiro run, no code changed. **Sound off:** Chrome started with `--mute-audio`, and the test driver replaces `speechSynthesis` before the page loads and only logs the text that would be spoken. Fresh profile, street video as fake camera.

| Check | Result |
|---|---|
| State after Block 1 (commit `0d1159b`), street video | sentence after the first Describe ("A bicycle to your right and a person to your right."); Describe enabled and focused after each cycle (**F9 fixed**); second press gives a new sentence |
| Same, Chrome's test pattern | first cycle: "I do not see anything I know. Try pointing the camera somewhere else." (**F7 fixed**); focus stays on Describe |
| State after Haunted Mirror tasks 6–10 (commit `59411e4`), **network throttled to 10 Mbit/s** | "Loading the vision model. The first time takes up to a minute." at once, "Still loading." about every 10 s, no false timeout, sentence after about 45 s, all spoken once (logged) (**F8 fixed**) |
| axe-core 4 in the page (team step from task 9) | **0 violations** after load and after a cycle |
| Tab order | Describe → Detail (shown: this Mac's Chrome reports WebGPU) → Speak toggle → counter panel |
| Safety text | visible in every state checked |
| **Offline reload** (team step from task 10): network switched off in Chrome, page reloaded | **the page does not load at all** (`ERR_INTERNET_DISCONNECTED` for the app page). → **F10** |

- **F10** (`apps/haunted-mirror/`): the app never registers the offline service worker from `kit/offline/`, and there is no `shell-manifest.json` for it. The Haunted Mirror spec has no task for offline use, although the README says "After that the apps work offline". Note for the fix: a service worker under `kit/offline/` only controls `/kit/offline/` unless the server sends `Service-Worker-Allowed`; a plain static host cannot, so the app needs its own small worker script in its folder that imports the kit's worker core.
- The earlier "0 requests after the first load" in the README comes from the team's measuring page (Tor 1, M5), not from the app.
- Chrome still warns about `willReadFrequently` on the frame canvas (speed only).
- Not checked: the voice itself (muted on purpose), a real camera, screen readers, Safari.

## Re-check after Kiro runs 67–68 (F10, offline use) and first check of Find by Voice, 21:19–21:25

Team work, no Kiro run, no code changed. Commit `880f444`, served from a copy of `apps/`, `kit/` and the output of `npm run vendor`. **Sound off** as before (`--mute-audio`, `speechSynthesis` replaced before load, spoken text only logged). Fresh profile, street video as fake camera, Chrome's fake microphone (a test tone, no speech).

### Haunted Mirror

| Check | Result |
|---|---|
| Service worker | `apps/haunted-mirror/sw.js` active; cache `spectrekit-shell-v1` with 28 files, the model files in `transformers-cache` |
| **Offline reload** (network switched off in Chrome, page reloaded) | **the page loads**, "Since load: 0 requests" after load, Describe works offline: "A bicycle to your right and a person to your right." **0 requests to other hosts. F10 fixed.** |
| First Describe online | loading message at once, sentence after about 8 s on this Mac (no throttling) |
| axe-core 4 | 0 violations after load and after a cycle |
| Tab order | Describe → Detail → Speak toggle → counter panel |
| **First-visit download** (fresh profile) | 11.2 MB from Hugging Face (model) + 42.0 MB from the app's own server = **53.2 MB**. The README's 38.7 MB was measured before offline use: the worker now also keeps the second pair of ONNX runtime files (`ort-wasm-simd-threaded.wasm`, 14.3 MB), which this Chrome does not use itself. README updated with the measured figure |

- **F11** (`apps/*/main.js` with `kit/net` counter): after the offline reload the page counter showed "1 requests, 26861777 bytes" for the ONNX runtime file, although it came from the offline cache, not the network. The counter cannot tell cache from network for same-origin files. Harmless for privacy (same origin only), but the README promise "after the first load it stays at zero" does not hold for this counter yet.

### Find by Voice (first browser check, tasks 1–9)

| Check | Result |
|---|---|
| Page, heading, title | "Find by Voice"; focus on Find after load; "Since load: 0 requests" |
| Safety text | exact wording, visible in every state checked |
| axe-core 4 | 0 violations after load and after a Find cycle |
| Tab order | Find → guiding-sound toggle → Speak toggle → counter panel |
| All modules import in real Chrome | matcher, direction, ui, camera, mic, counter panel, search loop, guidance: yes |
| Matcher in Chrome | "find my cup" → cup; "couch" → sofa; "hello", "about" → nothing; same results as the Node tests |
| Find with the fake microphone | "Loading the vision model…", "Loading the speech model…", "Say what you are looking for", then "I do not know that one." (the test tone is not a word); Find enabled and focused again. Speech model download: **32.1 MB** (README said about 28 MB; corrected) |

- Not checked: a real voice in the app (the team's separate single-word measurement on 1 Dec 21:01, recorded on the measuring page and not in the app: 6 of 20 object words right, 10 of 20 heard as nothing; whole sentence: 1 error in 11 words), the guiding sound (muted on purpose), offline reload of Find by Voice, a real camera, screen readers, Safari.
- The first run of the Haunted Mirror script stopped without a result (the driver waited for an answer that never came); the second run with the same copy went through. Cause not found.

## Note on test pictures (team decision, 1 Dec 21:28)

The street video used in the checks above was only a test input. The apps are not meant for streets ("Do not use it to cross streets"), so no street scene is used in the video, in screenshots for the submission or in the README. From now on the fake camera shows an indoor picture (two cats on a couch with two remote controls).

## Re-check after Kiro run 69 (F11), 21:31–21:36

Team work, no Kiro run, no code changed. Commit `02904d4`, sound off as before, **indoor picture** as fake camera (two cats on a couch, two remote controls), fresh profile each run. Three runs of the same script.

| Check | Result |
|---|---|
| Offline reload, then Describe (runs a and c) | page loads, **"Since load: 0 requests" after the offline Describe (F11 fixed)**; worker `sw.js?v=2`, cache `spectrekit-shell-v2`; 0 requests to other hosts |
| Sentence (run c, online and offline) | "A sofa in front of you and a cat to your left." |
| axe-core 4 | 0 violations after load and after a cycle |
| Run b | the test driver stopped after the first state (same as once before); no result, not counted |

- **F12** (`apps/haunted-mirror/main.js`, first Describe on a first visit), **seen in run a, not in run c**: "Loading the vision model…" for about 13 s, then at about 20 s "Nothing came back from the camera. Please press Describe to try again." The second press gave the right sentence. Likely cause (not proven): on a first visit the model load and the worker's download of the offline files (42 MB) run at the same time, and the first frame takes longer than the 10 s limit after the model is ready. A jury's first visit is exactly this case.
- Run a also had one offline Describe press with no reaction at all (no message, button enabled); run c reacted normally. Cause unknown; possibly the key press reached the page before it was ready after the reload. Not reproduced.

## F12 checks after Kiro runs 70–71 and the diagnosis, 21:46–22:15

Team work, no Kiro run, no code changed. Commit `984cde3`, sound off, indoor picture, fresh profile for every run.

| Runs | Window | Result |
|---|---|---|
| 5 first visits in a row | test window behind another app (the frontmost app on the Mac was a terminal) | 4 sentences ("A sofa in front of you and a cat to your left." after 5–8 s), 1 error after 37 s ("Still loading." at 15 and 25 s, then the camera message) |
| 3 first visits, each after 4 minutes with no Chrome test instance running, then 2 at once | same | 3 errors (2 of the 3 cold starts, 1 of the 2 warm ones), 2 sentences |
| 4 first visits with Chrome's throttling of covered windows switched off (`--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling`) | same | **4 of 4 sentences after 8–9 s** |

What the diagnosis logged in every failed run: `getUserMedia` answered within 0.5 s, the preview video played (readyState 4, time advancing, 640×480, track live), and the model finished loading at 5–9 s, as in the good runs. But no frame callback and **no detection at all** followed; in good runs the first detection came about 1 s after the video started. The kit's detection loop was driven by `requestAnimationFrame`, which Chrome pauses for a window that is covered.

- **F12 cause:** the detection loop depended on the window being visible. Partly a test artefact (the test window was in the background), but also a real weakness: a blind user may have the window covered or the screen dark. Fixed by Kiro run 75 (timer-driven loop). **Browser re-check pending:** the test Mac was asleep after 22:20.
- The team's first guess (the offline worker's download competing with the model load, run 70) was wrong: in the failing runs the worker had not even started. What run 70 added still helps: during a long first cycle the user hears "Still loading." every 10 s instead of silence.
- The user's own Chrome on the Mac was open during these runs (one process); it was not closed.

## Morning re-check after Kiro runs 72–77, 2 Dec 06:39–06:55

Team work, no Kiro run, no code changed. Commit `7f3d8cf`, sound off (`--mute-audio`, speech output stubbed), indoor test picture, fresh Chrome profile for every run, **without** the throttling switches from the diagnosis above. The frontmost app on the Mac was a terminal, as in the failing runs the night before.

| Check | Result |
|---|---|
| **F12:** 5 first visits of Haunted Mirror in a row, first Describe | **5 of 5 sentences** ("A sofa in front of you and a cat to your left.") after 10.5, 13.6, 14.0, 14.9 and 10.7 s; no camera message. F12 counts as fixed (run 75). |
| Landing page (`index.html`) | title and heading "SpectreKit", safety text, links to both apps; axe-core 4: 0 violations. Only a missing `favicon.ico` (404, cosmetic). |
| **Find by Voice:** first Find (fake microphone plays a test tone, not speech) | spoken in order: "Loading the vision model…", "Loading the speech model…", "Say what you are looking for, in a short sentence, for example: find my cup.", **"I did not catch that. Say it in a short sentence, for example: find my cup."** (asked again once, automatically), then "I do not know that one." Button back in focus. |
| Find by Voice: object list | `ul#object-list` with **80 entries**, reachable by Tab (first in the tab order after load); axe-core 4: 0 violations after load and after the Find cycle |
| Find by Voice: offline | worker `sw.js?v=7` active; after an offline reload the page loads and a Find runs through the same spoken steps; **"Since load: 0 requests"** |
| **Detail mode** (WebGPU adapter present) | Describe in basic mode first ("A sofa in front of you and a cat to your left."), then Detail: "Still describing." every 10 s, after **37 s** "Two cats laying on a pink blanket with remotes.", badge "Detail mode (WebGPU)"; a second Describe in Detail mode took **36 s**. Detail mode works end to end in the browser. |

- Detail mode is much slower in the browser than the earlier model-only figure in the README (5.4 s median): about 36 s per description on this Mac. The README now gives the browser figure.
- A real voice was not used (the house was asleep); a run with a real speaker is still open.

## Landing page after Kiro runs 78–79, 2 Dec 17:05–17:15

Team work, no code changed. Commit `a8d014f`, muted Chrome on the Mac, fresh profile.

| Check | Result |
|---|---|
| Content | heading "SpectreKit", the one sentence, ghost picture, safety text, two link-buttons to the apps (relative links), offline sentence, download note, source link (still a placeholder until the repository is public) |
| axe-core 4 | 0 violations in the dark and in the light colour scheme |
| Phone 360×640 | safety text and both buttons on the first screen; buttons 328×76 px |
| Reduced motion | no animation (one slow ghost animation otherwise) |
| Keyboard | Tab reaches both buttons and the source link in reading order, each with a visible focus ring |
| Favicon | present on the landing page; no 404 any more |

## Landing page version 2 (night scene, "Trick or treat?") after Kiro runs 82–84, 2 Dec 18:44–18:55

Team work, no code changed. Commit `76b36c0`, muted Chrome on the Mac, fresh profile for every run, device emulation for the screen sizes.

| Check | Result |
|---|---|
| axe-core 4 | **0 violations** in both looks (Trick, Treat), at 1280×720 and at 360×640 |
| Contrast (axe `color-contrast` and `color-contrast-enhanced`) | no violation; measured ratios **12.6–15.5 : 1** for heading, sentence, card texts, switch and notes, **8.7–9.1 : 1** for the source link. Where axe could not decide because the text lies over the scene (safety text, offline note and source link on the laptop, heading on the phone), the team measured the worst case itself: text colour against the lightest pixel of the scene under the text (text hidden for the screenshot): **at least 8.7 : 1** in both looks |
| First screen, 1280×720 | safety text ends at 225 px, both cards at 321 and 413 px, in both looks; no horizontal scrolling |
| First screen, 360×640 | safety text ends at 325 px, both cards at 447 and 539 px, in both looks; no horizontal scrolling |
| Switch | default "Trick, spooky look" checked; clicking "Treat, friendly look" stores `b`; after a reload Treat is still checked |
| Keyboard | Tab order: Haunted Mirror card → Find by Voice card → switch (one stop) → source link. On the switch, arrow right selects Treat (stored `b`), arrow left selects Trick (stored `a`); the choice survives a reload |
| Reduced motion | no running animation (2 otherwise: the slow ghost float) |
| Forced colours | page readable, safety text on the first screen (ends at 185 px on the phone) |
| Offline reload of the landing page itself | **fails**: Chrome shows its own offline page. See F13. (The apps themselves reload offline, see below.) |

- **F13** (`index.html`, REQ-LP-19 "SHALL work … offline"): the landing page has no service worker of its own; the apps' workers are scoped to their folders. After the first visit the page loads offline only from the browser's ordinary cache, and an offline reload fails. The apps are not affected. Open; needs a Kiro task (for example a small worker at the root that keeps `index.html`). Until then the page text "Works offline after the first visit; the counter on each page shows 0 requests." is true for the apps, not for the landing page.

Screenshots of both looks went to the team as real browser screenshots.

## Lights Out after Kiro runs 80–81, 2 Dec 18:44–18:58

Team work, no code changed. Commit `76b36c0`, muted Chrome on the Mac (speech output stubbed, `--mute-audio`), indoor test picture as the fake camera, a test tone as the fake microphone (not speech), fresh profile.

| Check | Result |
|---|---|
| Before | layer present, `aria-hidden="true"`, invisible (opacity 0); Lights Out button in the tab order (first after Find) |
| Press Lights Out | first spoken: "Lights out. Listen for the sound and the directions. Press Escape to stop."; the layer covers the whole page in black (opacity 1, z-index 1000) |
| While dark | Find, Lights Out, the result region, the object list and the safety text are neither `aria-hidden` nor `inert`, so a screen reader still reaches them; the result region keeps updating ("Loading the speech model…"); **axe-core 4: 0 violations** |
| Escape | layer gone within 1.5 s, "Stopped.", focus back on Find |
| Second Lights Out, no object named (test tone) | "Say what you are looking for…", "I did not catch that…", "I do not know that one."; the layer goes away by itself at the end of the cycle, focus on Find; axe-core 4: 0 violations |
| Fade | `opacity, visibility 0.25s`; with `prefers-reduced-motion: reduce` **none** |
| Offline (worker version 8 with the new module) | worker `sw.js?v=8` active; after an offline reload the page loads and a Find runs through; **"Since load: 0 requests"** |
| First run of this check | the fake camera file was missing on the Mac after a restart, so the app said "No camera was found on this device." and did not start the search; that is the intended message. Re-run with the file in place: results above |

- Not checked in the browser: "Lights on." when an object is centred (the test picture has no object the test tone could name; covered by the Node tests through `main.js`), and the screen-reader part of AC-FV-73 with NVDA and VoiceOver: it needs a person listening.

## After Kiro run 85 (centred threshold), 2 Dec 19:13–19:55

Team work, no code changed. Commit `f064e12`, muted Chrome on the Mac, indoor test picture, test tone as microphone.

| Check | Result |
|---|---|
| Lights Out | same as above: layer on, Escape ("Stopped."), second cycle ends by itself; axe-core 4: 0 violations before, while dark and after |
| Find by Voice online | full Find cycle, axe-core 4: 0 violations |
| Find by Voice offline | worker `sw.js?v=9` active; after an offline reload "Since load: 0 requests" and a Find runs through ("I do not know that one.") |
| Real camera and microphone (separate profile on the Mac, sound off) | camera "FaceTime HD" and the built-in microphone open; a Find and a Lights Out cycle run through |

- Not checked yet: the new threshold with a real cup in front of the camera (AC-FV-75), planned for the team's listening test.
- Unclear, not proven: in two runs on version 9, an Enter key event sent 8 s after the offline reload to the focused Find button did nothing; a click 4 s later started the search. Online the same Enter works. Probably the page was not wired up yet 8 s after an offline reload; to be checked again.
- **F14** (`kit/offline/sw.js`, cache-first shell): a browser that already has an older version keeps it. The worker serves `main.js` and `guidance.js` from its cache, and the worker script itself did not change, so the browser never installs version 9. Seen in the team's own test profile: after the files on the server were updated, the profile still ran version 8. First visits get the current version. Open; needs a Kiro task (for example: check the manifest from the network when online and update the cache when its version changed).

## Enter question after the offline reload: code reading, 3 Dec morning (team, no browser)

The Mac was asleep at 23:03 and at 06:20, so this is **not** checked in the browser again. What the code says (`apps/find-by-voice/main.js`, `ui.js`, `kit/boot.js`, `kit/detect/index.js`):

- While the app boots, Find is in phase `loading`: `disabled` and `aria-busy="true"`. The click and key handlers are bound only after `boot()` has finished; then `focusFind()` puts the focus back on Find.
- `boot()` waits for the voice list (up to 2 s in `detect`, up to 2 s more in `kit/speak`) and asks for the camera once to learn its facing mode. In the team's muted checks the speech stub has no voices, so both waits run to their limit, and the fake camera adds its own start-up time.
- So an Enter sent 8 s after the reload most likely reached a disabled button (or the page body), and the click 4 s later reached the finished app. That fits both runs and the fact that the same Enter works online, where the files and the camera are already warm.

Result: most likely a property of the test set-up (no voices, Enter sent too early), not a lost key press in normal use. **Unproven** until a browser check sends Enter only after the status says it is ready. No Kiro job is planned for it.

## F13 and F15 after Kiro runs 94–95, 3 Dec about 07:32 (team, muted)

Chrome on the team's Mac, own fresh check profile, `--mute-audio`, speech stub, fake devices, in the background. Copy of HEAD c66590f served on localhost.

| Step | Result |
|---|---|
| Landing page online, 6 s | controlled by `/sw.js`; cache `spectrekit-landing-v1` |
| Haunted Mirror online, 45 s (its worker registers after 30 s, F12) | controlled by `apps/haunted-mirror/sw.js?v=9`; caches landing + `spectrekit-hm-shell-v9` |
| Find by Voice online, 45 s | controlled by `apps/find-by-voice/sw.js?v=15`; all three caches present |
| Web server stopped, network off; landing → HM → FV → FV → HM → landing, then a reload | every page loads with its heading, each under its own worker; all three caches still present |

Result: **F13 and F15 fixed in the browser.** A first attempt with only 9 s per app showed the apps failing offline; that was the test, not the app: the apps register their worker only after 30 s or after the first finished cycle (F12). Not checked: the change-over in a browser that still holds caches with the old names (`spectrekit-shell-v8`, `-v14`); the design names the one-time double download and the 42 MB left behind per old cache.

## F14 update path, and the change-over to the new cache names, 3 Dec morning (team, muted)

Own fresh check profile, muted, in the background. Find by Voice first served at the state of Kiro run 90 (3674996: version 13, update check of REQ-41, old cache naming), visited twice (45 s, then 6 s); then the same folder switched to e37dd28 (version 15, own prefix) and visited three more times (12 s, 45 s, 45 s); then server stopped, network off, visit and reload.

| Run | After the switch | Offline afterwards |
|---|---|---|
| c | page kept running `main.js` version 13 under the version-13 worker in all three visits, although the manifest the page fetched said 15 | loads, but the old version |
| d | first visit already ran version 15 (from the refreshed cache); from the second visit on the version-15 worker controlled the page | loads, version 15 |
| c and d | the shell cache after the change-over was `spectrekit-shell-v15`, the **old** naming, filled by the old worker; no `spectrekit-fv-shell-v15` appeared | |

A third run (b) is not counted: the folder still held the new version from the run before.

Finding **F16 (open, not fixed):** for a browser that already has Find by Voice from before 3 Dec, the change-over is not reliable: in one of two runs the old version stayed, and in both the cache kept the old name, so an older Haunted Mirror worker in the same browser could still delete it (F15 for that browser only). New visitors are not affected (see the F13/F15 check above). Workaround for such a browser: clear the site data once. Why run c kept version 13 is not known; it was not looked into further (team decision on 3 Dec: only fixes from here on, and this affects only browsers that visited before 3 Dec).
