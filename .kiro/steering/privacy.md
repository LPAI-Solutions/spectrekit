---
inclusion: always
---

# Privacy

**Camera and voice never leave the device.**

## Hard rules

- After the model download, no network request except these origins:
  - `huggingface.co` / model CDN (models, one-time, then cached)
  - the site's own origin (page, assets, self-hosted WASM)
- No third-party CDNs. No fonts, analytics, or trackers from elsewhere.
- No telemetry, no error reporting service, no cookies, no localStorage of
  audio or frames.
- Camera frames are never stored or sent. Audio recordings stay local and
  are user-exported only.
- No real personal data in the repo; all demo content is fictional.

## The network counter proves it

- `kit/net/` wraps `fetch` and counts every request with origin and bytes.
- The counter is visible in the UI of both apps, always.
- A green counter at zero after model load is the acceptance test for
  "offline". If any request appears, it is a bug: file it, fix it, and
  update the origin list in this file if and only if it is a model origin.

## Review checklist for any change

1. Does it add a request? To what origin?
2. Does it store frames, audio, or text on disk or remotely?
3. Does the counter still show zero after models are cached?
