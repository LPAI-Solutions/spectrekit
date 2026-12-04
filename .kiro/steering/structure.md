---
inclusion: always
---

# Structure

Plain ES modules, no bundler. One folder per building block, one per app.

```
spectrekit/
├── kit/
│   ├── see/        # camera + detection: basic (D-FINE small/nano, transformers.js WASM)
│   │               # and detail (Florence-2, WebGPU) modes, side mapping
│   ├── hear/       # microphone + transcription: Whisper tiny.en, Moonshine fallback (team, 4 Dec)
│   ├── speak/      # speechSynthesis localService only (no fallback voice; Kokoro-82M removed in run 74)
│   └── net/        # network counter: every request, origin, bytes
├── apps/
│   ├── haunted-mirror/   # live camera description app
│   └── find-by-voice/    # voice-named object search app
├── tests/          # browser tests, run headless where possible
├── docs/           # usage, model credits, offline verification guide
├── .kiro/steering/ # these files
├── README.md
└── LICENSE         # MIT
```

## Rules

- kit/ blocks are app-agnostic: no app-specific imports inside kit/.
- Apps compose blocks; apps never talk to models directly.
- Shared UI primitives belong in the app or a small shared module, not kit/.
- Every block exposes a minimal async init + start/stop API.
- wasmPaths and model URLs live in kit/net/ or a shared config, not inline
  in app code.
