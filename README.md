# SpectreKit

> Draft. Not public yet. "SpectreKit" and the app names are working titles.
> Lines marked **[when built]** describe parts that are specified but not built yet; they are checked against the running apps before release.

**Camera and voice never leave your device.**

SpectreKit is a small kit for apps that see, hear and speak, for blind and low-vision people. Everything runs in the browser. There is no account, no server and no tracking.

**Download:** The first visit downloads the models once from Hugging Face, about 40 MB for basic mode (measured: 38.7 MB on a fresh browser profile). The speech model for Find by Voice adds about 28 MB. The optional detail model (Florence-2, about 223 MB) loads only when you press **Detail**. After that the apps work offline.

## Two apps on one kit

| App | What it does | Folder |
|---|---|---|
| **Haunted Mirror** | Says what is in front of the camera and on which side: "A cup to your left and a chair in front of you." | `apps/haunted-mirror/` |
| **Find by Voice** (working title) | You say what you are looking for ("find my cup"). When the camera sees it, the app tells you where: "Cup, to your left." | `apps/find-by-voice/` |

Both apps are built from the same three blocks in `kit/`: **see**, **hear**, **speak**.

## What it can and cannot do

- **Basic mode** works in every modern browser. It knows 80 everyday objects (the COCO classes: cup, chair, bottle, laptop, ...) and says on which side of the picture they are.
- **Detail mode** needs WebGPU. It writes a full sentence about the picture. It is slow on older computers (median 5.4 s per picture on an Intel MacBook Pro with a Core i5 and 8 GB).
- **Find by Voice** only finds those 80 objects. For anything else it says "I do not know that one."
- Directions come only from where the object is in the picture: left, in front, right. The apps do not measure distance.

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
npm install        # dev dependency only: fast-check for the tests
npm test           # node --test, 234 tests at the time of writing
```

**[when built]** Serve the repository with any static web server and open `apps/haunted-mirror/` or `apps/find-by-voice/`.

## How we built it with Kiro

Specs, steering, hooks and agents are in `.kiro/`. Every Kiro run is logged with its time and credits in `docs/kiro-build-log.md`. What was written outside Kiro is listed in `docs/NOT-BUILT-BY-KIRO.md`. The full report is `docs/kiro-report.md`.

## Third-party models and code

Licenses of all models and libraries: `docs/THIRD-PARTY.md`.

## License

MIT, see `LICENSE`.
