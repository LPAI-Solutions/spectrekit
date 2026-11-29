---
inclusion: fileMatch
fileMatchPattern: "kit/hear/**"
---

# Hear block

## Responsibilities

- Capture microphone audio (MediaRecorder or AudioContext).
- Transcribe on-device: Moonshine tiny int8 (primary), Whisper tiny.en
  (fallback when Moonshine fails to load).
- Return transcript segments with timestamps for Grandma's Tapes chapter
  detection.

## Rules

- Audio never leaves the device. Buffer only what is needed for inference;
  release after.
- Try Moonshine first; if init throws or the WASM load fails, switch to
  Whisper silently and log the reason to the console only.
- Do not fall back to any cloud speech API under any circumstances.
- Expose: `init(config)`, `start()`, `stop()`, event/callback for each
  transcript segment.
- Segment shape: `{ text: string, startMs: number, endMs: number }`.
- Record the loaded model name in module state so the UI can show which
  model is active.
- WASM / model files self-hosted; no CDN.
