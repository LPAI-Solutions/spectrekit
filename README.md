# SpectreKit

**Camera and voice never leave your device.**

SpectreKit is a small kit for apps that see, hear and speak, for blind and low-vision people. Everything runs in the browser: no account, no server, no tracking. **After the first visit both apps work offline**, and there is a network counter on the page: after an offline reload with Wi-Fi switched off it shows **"Since load: 0 requests"** (checked in Chrome for both apps, `docs/browser-check-haunted-mirror-2026-12-01.md`). It counts the page's own fetch requests, not files that the offline copy or the browser's model cache answers; if the computer is connected but has no internet, it shows the one 404 request for an optional model file.

**AI in the making, not in the use:** Kiro wrote most of the code; our own AI assistant helped our team with the rest of the code, the checks and the texts. It is not part of the apps. When you use them, recognition and speech run on your device and no online AI service is involved; the browser only downloads the models once, before their first use.

**Who it is for, honestly:** people who cannot see the picture and want to know what is in front of the camera, or where a common object is. So far only the team has tried the apps; **no blind or low-vision person has tested them yet.** The numbers below are our own measurements.

**How the team tried them:** with a muted browser, test pictures and screen-reader checks, and on 4 Dec with the real camera of a laptop. In the first two runs of Find by Voice by one person (before the question was shortened), the app spoke and recognised the object. But it said "to your right" for a bottle in the left hand, and the person found it quite slow. Both led to changes the same day, see below. After them, the same person held an object in the middle, on the right and on the left, in two searches, and the app said the side correctly.

**Demo:** https://lpai-solutions.github.io/spectrekit/ (Chrome on a laptop or desktop). Or [run it locally](#run-it-locally).

**Video:** https://youtu.be/XRU7qLoCtco (2:29)

![The SpectreKit start page at night: a ghost with a lantern in a dark room, the safety text, and two large buttons for Haunted Mirror and Find by Voice](docs/media/landing-page-trick.png)

*The start page in the default "Trick" look (real browser screenshot, 1280×720).*

**Not a mobility aid. Do not use it to identify medication or cross streets.**

## Two apps on one kit

| App | What it does | Folder |
|---|---|---|
| **Haunted Mirror** | Says what is in front of the camera and on which side: "A cup to your left and a chair in front of you." | `apps/haunted-mirror/` |
| **Find by Voice** | You say what you are looking for in a short sentence ("find my remote"). If it did not catch it, it asks once more; you can also pick the object from a list of 80 with the screen reader. When the camera sees it, the app tells you where: "Remote, to your left." An optional **Lights Out** mode ("Lights Out: search with the screen off") turns the screen black while it searches; you find the object by the spoken directions and the guiding sound alone. | `apps/find-by-voice/` |

Both apps are built from the same three blocks in `kit/`: **see**, **hear**, **speak**.

## What it can and cannot do

- **Basic mode** works in every modern browser. It knows 80 everyday objects (the COCO classes: cup, chair, bottle, laptop, ...) and says on which side of the picture they are.
- **Detail mode** needs WebGPU. It writes a full sentence about the picture. It is slow on older computers: about 36 s per description in our browser check on an Intel MacBook Pro with a Core i5 and 8 GB; while it works, the app says "Still describing." every 10 seconds.
- **Find by Voice** only finds those 80 objects. For anything else it says "I do not know that one."
- Directions come only from where the object is in the picture: left, in front, right. "In front of you" means that the middle of the object is in the middle third of the picture. The apps do not measure distance; Find by Voice says a side when two pictures in a row show it, so it needs a moment after the object stops moving (about 0.6 s longer than with one picture on our Linux computer; not measured on the laptop). "far" and "close" only mean small or large in the picture.
- **Meant for things nearby.** On 4 Dec, in a test by one person with the built-in camera of a laptop, Find by Voice did not find a small object (an apple) from about 1.5 metres away. That is one observation, not a measured range: how far it works depends on the camera, the size of the object and the light. If the app does not find something, go closer.
- **Left and right depend on which way the camera points.** A webcam above the screen points at you, so your left hand is on the right of the picture, and the apps swap the sides. Many laptop cameras do not tell the browser where they point: then the apps assume that they point at you; on a phone or tablet they ask for the rear camera and assume that it points away. If that is wrong, for example when you turn the laptop round to show the room, switch off **Camera faces me** (a checkbox in both apps, reachable with Tab). The choice survives a reload and holds for both apps in the same browser tab; a new tab or window starts with the assumption again. Until 4 Dec the apps got this wrong on laptops. With a real camera both positions were tried on 4 Dec, each in a few searches by one person: camera pointing at you with the box on, laptop turned to the room with the box off. The sides were right.
- Guiding sound (optional, Find by Voice): while the object is in view, a sound comes from its side and beats faster as it gets more central and larger in the picture; a final tone and "Right in front of you." when it is centred. "Larger in the picture" is not a distance measurement. Can be switched off.
- Lights Out (optional, Find by Voice): the **Lights Out** button next to Find starts the same search with the screen black. The app says "Lights out. Listen for the sound and the directions. Press Escape to stop." first. The screen comes back, and the app says "Lights on.", when the object is right in front of you; it also comes back when the search times out, when you press Escape or Stop, when you activate any button, or when an error message is shown. The black layer is visual only: the page below stays available to a screen reader. Lights Out needs speech and the guiding sound, so it turns both on for that search if they are off and puts your settings back afterwards. Nothing is stored or sent.
- If you reload with the network on, the model library asks Hugging Face once for an optional file that does not exist (404, 15 bytes); the counter shows it as 1 request. Offline it is 0. No camera picture or recording is in that request.
- Speech output uses only the voices installed on your device. If there is none, the apps show the result as text and say so; they never send text to an online voice.
- Start to speak after the app says "Start now." It listens for five seconds, then says "One moment." while it works (about 1 to 1.5 s per sentence on our Linux computer; not measured on the laptop). If it hears nothing, it says so and points to the microphone and the list.
- **Find by Voice is slow compared with a conversation.** You wait for the spoken question, then the app always listens for the full five seconds, then it works out what you said and looks at the picture. From the second Find on the same page, the question is shorter ("What are you looking for? Start now.") and the loading message is left out unless loading takes longer than three seconds. By calculation this saves about 7 seconds. We have not measured the whole wait on the laptop. Choosing from the list skips the question and the listening.
- Speech recognition is not dictation. It is tuned to recognise the names of the 80 objects, not free text.
- After the first Find, the microphone stays on until you close the page, so the app can hear "stop" during a search. The browser shows that it is on. Audio is processed on your device and not sent anywhere (checked: offline, the page counter shows 0 requests).
- Offline with both apps and the landing page in one browser: until 3 Dec the two apps deleted each other's offline copy, and the landing page itself did not reload offline (findings F15 and F13). Fixed in Kiro runs 94–95 and checked in the browser on 3 Dec (one profile, all three pages, server stopped: all load). If your browser already has an offline copy from before 3 Dec, the change-over is not reliable (finding F16: in one of two checks the old version stayed): clear the site data once. The old copy is about 42 MB per app.
- The apps count as offline when the browser itself reports no connection, for example with Wi-Fi switched off. When the computer is connected but the internet cannot be reached, the vision model does not load, even if it was downloaded before; the app then says "The vision model failed to load. Please reload the page." Switching Wi-Fi off and reloading is the way around it (seen on 4 Dec in a simulated test of the public demo in Chrome on Linux; not changed).
- **iPhone:** Find by Voice does not work reliably on an iPhone. In the team's tests on 3 Dec (Safari and Firefox on iOS) speech output and the microphone failed; the fixes we tried are not part of this version. Everything in this README was tested in Chrome: on a laptop, and the last version (4 Dec) mostly in a headless Chrome on a Linux computer with a test picture as the camera.
- Bluetooth headphones switch to mono while the microphone is on, so the guiding sound cannot come from the side. Use wired headphones, or choose the built-in microphone as the input. Closing the microphone during the search is a known limit we have not changed yet.

## Safety

**Not a mobility aid. Do not use it to identify medication or cross streets.**

Camera frames and voice recordings are never stored or sent.

## Try it

Open https://lpai-solutions.github.io/spectrekit/. Then:

1. Open the link in Chrome on a laptop or desktop (tested in Chrome; not on iPhone, see above). Allow the camera (and the microphone for Find by Voice).
2. Press **Enter**. Haunted Mirror describes the picture; Find by Voice asks what you are looking for.
3. The first time, the models are downloaded after this key press. The app says "Loading the vision model. The first time takes up to a minute." and goes on by itself; there is no separate message when it is ready.

Screen readers: a step-by-step test path for NVDA and VoiceOver is in `docs/screen-reader-test-path.md`. Its log is still empty: nobody has walked through all steps yet.

## Spec → task → test → hook: one real example

The offline promise above, traced through what Kiro built:

1. **Spec** — `.kiro/specs/spectrekit-core/requirements.md`, REQ-28: *"When the network counter is queried after models are cached and the app is running offline, `requestCount` SHALL be 0."*
2. **Task** — our browser check found that answers from the app's own offline cache were still counted (finding F11). Kiro added task 14 in `.kiro/specs/spectrekit-core/tasks.md`: *"Do not count shell-cache answers in the network counter"*.
3. **Test** — `tests/net-cache-hits.test.js` checks that a cached answer carries the header `x-spectrekit-from-cache` and is not counted. The team ran all tests 10 times in a row, green; the browser re-check then showed "Since load: 0 requests" offline.
4. **Hook** — the `net-guard` hook (`scripts/hooks/net-guard.sh`, wired in `.kiro/agents/builder.json`) stops Kiro itself from adding a third-party URL to the kit or the apps. In run 9 we asked Kiro to write `fetch('https://unpkg.com/pkg')` into `kit/`; Kiro's JSON log shows the write `failed` with "PreToolHook blocked the tool execution: net-guard BLOCKED", and the file was never created (also runs 12 and 21, [build log](docs/kiro-build-log.md)).

## Numbers we measured

| Measured on a weak laptop (Intel Core i5, 4 cores, 8 GB, Chrome) | |
|---|---|
| First visit to Haunted Mirror, fresh profile: data downloaded | **53.2 MB** (11.2 MB model from Hugging Face, 42.0 MB from the app's own server; measured 1 Dec, same result on a Linux computer on 4 Dec) |
| First visit, 10 Mbit/s: page open to first spoken sentence | not timed with the current version. Older versions: 39.9 s on 30 Nov (measuring page, 38.7 MB), about 45 s on 1 Dec (Haunted Mirror before offline use was added) |
| Object recognition (D-FINE small, WASM), 10 test pictures | **8 of 10** right, **1.34 s** median per picture |
| Network requests after the first load (offline test) | **0** |
| Speech recognition (Whisper tiny.en), 10 recorded sentences ("find my …"), one speaker, run through the app's recording format on a Linux computer, not on the laptop above | **8 of 10** objects recognised (Moonshine tiny, our first model: 4 of 10, five of them empty). On 60 sentences spoken by three synthetic voices: **54 of 60** (Moonshine tiny: 40). Neither is a general hit rate, so Find by Voice only listens for a fixed list of 80 objects and offers the list |

| Built with Kiro | |
|---|---|
| Kiro CLI runs, each logged with time and credits | **95**, 430.27 credits: 46.45 of the November free plan, 50.00 of the December free plan and 333.82 of a Kiro Pro plan ([build log](docs/kiro-build-log.md)) |
| Specs → tasks → tests | each of the 35 numbered correctness properties in the specs of the kit and the two apps has a fast-check test; **1316 tests** in total, **78** of them property tests, green 10 times in a row |
| Hooks that block (proved in Kiro's JSON log) | third-party URLs, secrets |
| Kiro's mistakes, found and fixed | all listed in the build log |

**Download:** The first visit downloads the models once from Hugging Face: 11.2 MB for basic mode. The speech model for Find by Voice (Whisper tiny.en) adds about 43.5 MB (measured in a fresh browser profile). For offline use the apps also keep the ONNX runtime files in the browser; with them the first visit of Haunted Mirror downloaded 53.2 MB in total (measured 1 Dec on Chrome, fresh profile). The optional detail model (Florence-2, about 357 MB) loads only when you press **Detail**. After that the apps work offline (checked for both apps in Chrome with the network switched off: the page reloads, works, and the counter shows 0 requests).

## Run it locally

```sh
npm install        # dev dependencies: fast-check for the tests, transformers.js to copy from
npm run vendor     # copies transformers.js and the ONNX WASM files from node_modules
npm test           # node --test, 1316 tests at the time of writing
```

Serve the repository with any static web server (for example `python3 -m http.server`) and open `apps/haunted-mirror/` or `apps/find-by-voice/`. The GitHub Pages workflow in `.github/workflows/pages.yml` builds the same files for the hosted demo.

## How we built it with Kiro

Specs, steering, hooks and agents are in `.kiro/`. Every Kiro run is logged with its time and credits in `docs/kiro-build-log.md`. What was written outside Kiro is listed in `docs/NOT-BUILT-BY-KIRO.md`; that work, including the product code changed after the last Kiro run, was done by our team with our own AI assistant. The full report is `docs/kiro-report.md`.

## Third-party models and code

Licenses of all models and libraries: `docs/THIRD-PARTY.md`.

## License

MIT, see `LICENSE`.
