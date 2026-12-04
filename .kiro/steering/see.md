---
inclusion: fileMatch
fileMatchPattern: "kit/see/**"
---

# See block

## Responsibilities

- Open the camera stream, pick the facing mode, derive side (left/center/right).
- Basic mode: D-FINE small (`onnx-community/dfine_s_coco-ONNX`, q8, threshold 0.5) via the transformers.js object-detection pipeline on WASM. Load first,
  always available, 80 COCO classes. For slow devices, D-FINE nano
  (`onnx-community/dfine_n_coco-ONNX`, fp32, threshold 0.3) is the
  one-line alternative; change `BASIC_MODEL` in `kit/config.js`. No
  automatic switching.
- Detail mode: Florence-2-base-ft q4f16 via transformers.js v4 on WebGPU.
  Only activated when `navigator.gpu` exists and adapter reports `shader-f16`.

## Side mapping

Side comes from the bounding-box center relative to frame width:
- `< 1/3` → "left"
- `1/3–2/3` → "center" (the middle third; 0.4–0.6 until the team change of 4 Dec 2026)
- `> 2/3` → "right"

For front camera (`facingMode: 'user'`) swap left and right so user-space
directions are correct.

## Rules

- Never store or transmit frames. Inference is in-frame; discard after.
- If WebGPU is unavailable, fall through to basic mode silently; never error.
- WASM files are self-hosted (wasmPaths). No CDN.
- Expose: `init(config)`, `start()`, `stop()`, event/callback for each result.
- Results shape: `{ label: string, side: 'left'|'center'|'right', score: number, mode: 'basic'|'detail' }`.
- Keep model loading logic in `kit/see/`; side mapping in `kit/see/side.js`.
