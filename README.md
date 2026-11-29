# SpectreKit

> Draft. Not public yet. Name is a working title.

**Camera and voice never leave your device.**
SpectreKit is a small template for hearing, seeing and speaking AI that runs entirely in the browser.
One-time model download (~210 MB) from Hugging Face; after that it works fully offline.

## Two apps on one kit

| App | What it does | Folder |
|---|---|---|
| **Haunted Mirror** | Tells a blind or low-vision person what is in front of the camera: "A cup. To your left." | `apps/haunted-mirror/` |
| **Grandma's Tapes** | Records spoken stories and turns them into an audiobook with chapters | `apps/grandmas-tapes/` |

Both apps share the same three building blocks in `kit/`: **see**, **hear**, **speak**.

## Modes

- **Detail mode (WebGPU):** Florence-2 writes a full sentence.
- **Basic mode (no WebGPU):** names 80 common objects and their side. Works in every modern browser.

## Safety

Not a mobility aid. Do not use it to identify medication or cross streets.
Camera frames are never stored or sent.

## Try it

_Link follows._ Testing instructions in three steps follow.

## How we built it with Kiro

_Filled in from the build log: specs, hooks, steering, agents, MCP, credits, hours._

Guard-rail hooks (`net-guard`, `secret-guard`, and three informational hooks) run as POSIX sh scripts under the `spectrekit-hooks` agent. They block writes to `kit/` or `apps/` that contain third-party CDN URLs or secrets, and remind the agent to run tests and update docs after changes. See `scripts/hooks/` and `docs/kiro-build-log.md`.

## License

MIT, see `LICENSE`.
