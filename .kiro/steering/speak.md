---
inclusion: fileMatch
fileMatchPattern: "kit/speak/**"
---

# Speak block

## Responsibilities

- Speak text aloud on-device.
- Primary: browser `speechSynthesis` filtered to `localService: true` voices
  only. Never use a cloud voice.
- No local voice: nothing is spoken (a default voice could be a network
  voice). `getVoiceName()` returns `null`; the apps show the text and say
  so once: "No voice found on this device. Results are shown as text."
  Never use a cloud voice. (A Kokoro-82M fallback was removed: no app
  passed a loader.)

## Rules

- Never send text to a remote TTS API.
- Prefer local OS voices (localService) because they are fast and work
  offline.
- Expose: `init()`, `speak(text)`, `cancel()`, `isSpeaking()`, `setEnabled()`,
  `queueLength()`, `getVoiceName()`, `whenIdle()` (resolves when nothing is
  playing or queued), `pendingChars()`.
- Keep a reference to the utterance in flight until its end or error event:
  Chrome can garbage-collect it and then never fire `onend`.
- Respect the 'Speak results' toggle that apps expose: when off, stay silent
  so screen readers (which already speak) are not doubled.
- Keep utterance queue short (max 2 pending). Cancel before queue fills to
  avoid stale reads.
