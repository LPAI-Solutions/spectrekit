---
inclusion: always
---

# Tech

## Stack

- Plain HTML, CSS, and ES modules. No framework, no build step unless a
  concrete need arises (then document it here).
- Web standard APIs: getUserMedia, MediaRecorder, WebGPU, CacheStorage,
  Service Worker, speechSynthesis, AudioContext.
- Libraries: transformers.js v4, ONNX Runtime Web (WASM files self-hosted
  via `wasmPaths`), coi-serviceworker for SharedArrayBuffer on GitHub Pages.

## Models (with fallbacks)

| Block | Primary | Fallback |
|---|---|---|
| see detail | Florence-2-base-ft q4f16 (transformers.js v4, WebGPU only) | none, basic mode is the fallback |
| see basic | D-FINE small `onnx-community/dfine_s_coco-ONNX` q8 11.2 MB (transformers.js v4, WASM, 80 COCO classes, threshold 0.5); for slow devices swap to D-FINE nano `onnx-community/dfine_n_coco-ONNX` fp32 15.3 MB threshold 0.3 — one-line change in `kit/config.js`, no automatic switching | always available |
| hear | Whisper tiny.en (order changed by the team on 4 Dec, not Kiro) | Moonshine tiny int8 |
| speak | browser speechSynthesis with `localService: true` | none: without a local voice the apps show the text and say so once |

## WebGPU detection

- Use WebGPU only if `navigator.gpu` exists AND shader-f16 feature is
  present (`adapter.features.has('shader-f16')`).
- If not, stay in basic mode. Never assume WebGPU; always test at runtime.

## Offline strategy

- Models cached in browser CacheStorage after first download.
- Service worker caches the page and static assets.
- ONNX Runtime WASM files self-hosted (wasmPaths), no CDN.
- After first load the app must work with the network off. Verify with
  the network counter (see privacy.md) at zero.
