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

Screenshot: kept by the team, not in the repository (the street picture in the preview; the sentence is below the visible part).
