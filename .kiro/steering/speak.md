---
inclusion: fileMatch
fileMatchPattern: "kit/speak/**"
---

# Speak block

## Responsibilities

- Speak text aloud on-device.
- Primary: browser `speechSynthesis` filtered to `localService: true` voices
  only. Never use a cloud voice.
- Mandatory fallback: Kokoro-82M when no local voice is available (empty
  `getVoices()` list or zero `localService` voices after the `voiceschanged`
  event fires).

## Rules

- Never send text to a remote TTS API.
- Prefer local OS voices (localService) because they are fast and work
  offline. Kokoro covers the case where the OS has none.
- Expose: `init()`, `speak(text, options)`, `cancel()`, `isSpeaking()`.
- Respect the 'Speak results' toggle that apps expose: when off, stay silent
  so screen readers (which already speak) are not doubled.
- Keep utterance queue short (max 2 pending). Cancel before queue fills to
  avoid stale reads.
- For Kokoro, stream audio via AudioContext; avoid re-downloading model on
  each call. Cache the model session in module state after first init.
