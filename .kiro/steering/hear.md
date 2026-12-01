---
inclusion: fileMatch
fileMatchPattern: "kit/hear/**"
---

# Hear block

## Responsibilities

- Capture microphone audio (MediaRecorder or AudioContext).
- Transcribe on-device: Moonshine tiny int8 (primary), Whisper tiny.en
  (fallback when Moonshine fails to load).
- Provide both continuous segment events (used by Find by Voice's
  cancel-by-voice path) and a one-shot `listenOnce()` short-phrase
  transcription (used by Find by Voice to capture "find my cup").
- Return transcript segments with timestamps.

## Rules

- Audio never leaves the device. Buffer only what is needed for inference;
  release after.
- Try Moonshine first; if init throws or the WASM load fails, switch to
  Whisper silently and log the reason to the console only.
- Do not fall back to any cloud speech API under any circumstances.
- Expose: `init(config)`, `start()`, `stop()`, `listenOnce({maxDurationMs})`,
  event/callback for each transcript segment.
- Segment shape: `{ text: string, startMs: number, endMs: number }`.
- Record the loaded model name in module state so the UI can show which
  model is active.
- Recognition is tuned for short phrases, not dictation. Find by Voice
  matches transcripts against a fixed list of 80 object names and aliases;
  it must tolerate mis-heard words (measured: 29.5% word error rate on a
  laptop microphone, team measurement 2026-11-30).
- WASM / model files self-hosted; no CDN.

Note: the original consumer of this block (Grandma's Tapes) was cancelled;
its spec is kept as a record in `.kiro/specs/grandmas-tapes/` and must not
be edited. Find by Voice is the current consumer.
