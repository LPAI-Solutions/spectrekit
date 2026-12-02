# SpectreKit

> Draft. Not public yet. "SpectreKit" and the app names are working titles.
> Lines marked **[when built]** describe parts that are specified but not built yet; they are checked against the running apps before release.

**Camera and voice never leave your device.**

SpectreKit is a small kit for apps that see, hear and speak, for blind and low-vision people. Everything runs in the browser. There is no account, no server and no tracking.

| Measured on a weak laptop (Intel Core i5, 4 cores, 8 GB, Chrome) | |
|---|---|
| First visit, fresh profile, 10 Mbit/s: page open to first spoken sentence | **39.9 s**, 38.7 MB downloaded |
| Object recognition (D-FINE small, WASM), 10 test pictures | **8 of 10** right, **1.34 s** median per picture |
| Network requests after the first load (offline test) | **0** |
| Speech recognition (moonshine-tiny, laptop microphone), 10 read sentences | **29.5 %** word errors, so Find by Voice only listens for a fixed list of 80 words |

| Built with Kiro | |
|---|---|
| Kiro CLI runs, each logged with time and credits | **77**, 268.24 credits ([build log](docs/kiro-build-log.md)) |
| Specs → tasks → tests | every task from a Kiro spec; **839 tests**, **60 fast-check property tests**, green 10 times in a row |
| Hooks that block (proved in Kiro's JSON log) | third-party URLs, secrets |
| Kiro's mistakes, found and fixed | all listed in the build log |

**Download:** The first visit downloads the models once from Hugging Face, about 40 MB for basic mode (measured: 38.7 MB on a fresh browser profile). The speech model for Find by Voice adds about 32 MB (measured: 32.1 MB). For offline use the apps also keep the ONNX runtime files in the browser; with them the first visit of Haunted Mirror downloaded 53.2 MB in total (measured 1 Dec on Chrome, fresh profile). The optional detail model (Florence-2, about 223 MB) loads only when you press **Detail**. After that the apps work offline (checked for both apps in Chrome with the network switched off: the page reloads, works, and the counter shows 0 requests).

## Two apps on one kit

| App | What it does | Folder |
|---|---|---|
| **Haunted Mirror** | Says what is in front of the camera and on which side: "A cup to your left and a chair in front of you." | `apps/haunted-mirror/` |
| **Find by Voice** (working title) | You say what you are looking for in a short sentence ("find my cup"). If it did not catch it, it asks once more; you can also pick the object from a list of 80 with the screen reader. When the camera sees it, the app tells you where: "Cup, to your left." | `apps/find-by-voice/` |

Both apps are built from the same three blocks in `kit/`: **see**, **hear**, **speak**.

## What it can and cannot do

- **Basic mode** works in every modern browser. It knows 80 everyday objects (the COCO classes: cup, chair, bottle, laptop, ...) and says on which side of the picture they are.
- **Detail mode** needs WebGPU. It writes a full sentence about the picture. It is slow on older computers: about 36 s per description in our browser check on an Intel MacBook Pro with a Core i5 and 8 GB; while it works, the app says "Still describing." every 10 seconds.
- **Find by Voice** only finds those 80 objects. For anything else it says "I do not know that one."
- Directions come only from where the object is in the picture: left, in front, right. The apps do not measure distance.
- Guiding sound (optional, Find by Voice): while the object is in view, a sound comes from its side and beats faster as it gets more central and larger in the picture; a final tone and "Right in front of you." when it is centred. "Larger in the picture" is not a distance measurement. Can be switched off.
- Speech output uses only the voices installed on your device. If there is none, the apps show the result as text and say so; they never send text to an online voice.
- Speech recognition is not dictation. It is tuned to recognise the names of the 80 objects, not free text.

## Safety

**Not a mobility aid. Do not use it to identify medication or cross streets.**

Camera frames and voice recordings are never stored or sent.

## Try it

**[when built]** Link to the hosted demo. Then:

1. Open the link in Chrome, Edge or Safari. Allow the camera (and the microphone for Find by Voice).
2. Wait for the one-time download. The page says when it is ready.
3. Press **Enter**. Haunted Mirror describes the picture; Find by Voice asks what you are looking for.

Screen readers: tested path for NVDA and VoiceOver in `docs/screen-reader-test-path.md`.

## Run it locally

```sh
npm install        # dev dependencies: fast-check for the tests, transformers.js to copy from
npm run vendor     # copies transformers.js and the ONNX WASM files from node_modules
npm test           # node --test, 839 tests at the time of writing
```

Serve the repository with any static web server (for example `python3 -m http.server`) and open `apps/haunted-mirror/` or `apps/find-by-voice/`. The GitHub Pages workflow in `.github/workflows/pages.yml` builds the same files for the hosted demo.

## How we built it with Kiro

Specs, steering, hooks and agents are in `.kiro/`. Every Kiro run is logged with its time and credits in `docs/kiro-build-log.md`. What was written outside Kiro is listed in `docs/NOT-BUILT-BY-KIRO.md`. The full report is `docs/kiro-report.md`.

## Third-party models and code

Licenses of all models and libraries: `docs/THIRD-PARTY.md`.

## License

MIT, see `LICENSE`.
