---
inclusion: fileMatch
fileMatchPattern: "kit/hear/**"
---

# Hear block

## Responsibilities

- Capture microphone audio (MediaRecorder or AudioContext).
- Transcribe on-device: Whisper tiny.en (primary), Moonshine tiny int8
  (fallback when Whisper fails to load).
- Provide a one-shot `listenOnce()` short-phrase transcription (used by
  Find by Voice to capture "find my cup" and for voice cancel).
- Return the transcript with timestamps.

## Rules

- Audio never leaves the device. Buffer only what is needed for inference;
  release after.
- Try Whisper first; if init throws or the WASM load fails, switch to
  Moonshine silently and log the reason to the console only.
- Do not fall back to any cloud speech API under any circumstances.
- Expose: `init(config)`, `stop()`, `listenOnce({maxDurationMs})`.
- Result shape: `{ text: string, startMs: number, endMs: number }`.
- Recognition is tuned for short phrases, not dictation. Find by Voice
  matches transcripts against a fixed list of 80 object names and aliases;
  it must tolerate mis-heard words (measured: 29.5% word error rate on a
  laptop microphone, team measurement 2026-11-30).
- WASM / model files self-hosted; no CDN.

Note: the original consumer of this block (Grandma's Tapes) was cancelled;
its spec is kept as a record in `.kiro/specs/grandmas-tapes/` and must not
be edited. Find by Voice is the current consumer.

Team note (4 Dec, not Kiro): the order of the two speech models was corrected
here after the team's change from Moonshine to Whisper.
