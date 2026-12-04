---
inclusion: always
---

# Product

SpectreKit is a browser-only template for hearing, seeing and speaking AI.
Camera and voice never leave the device. One-time model download from
Hugging Face, then fully offline. Measured: basic mode 53.2 MB (including the
offline files), speech model 43.5 MB, optional detail model about 357 MB
(loads only on request). Sizes corrected by the team on 4 Dec, not by Kiro.

## Purpose

Show that assistive vision and voice AI can run with zero cloud dependency
and zero telemetry, in plain web technology anyone can fork.

## Users

- Blind and low-vision people using Haunted Mirror to know what is in front
  of the camera ("A cup. To your left.").
- Blind and low-vision people using Find by Voice to search for a named object
  by saying what they want ("find my cup") and hearing where it is.
- Developers who fork the kit to build their own on-device apps.

## Two apps, one kit

- `apps/haunted-mirror/`: describes camera view, with side (left/center/right).
- `apps/find-by-voice/`: user names an object by voice; app watches the camera
  and reports which side the object is on when it appears. Knows the 80 COCO
  classes; says "I do not know that one." for anything else.

Note: Grandma's Tapes was cancelled; its spec is kept as a record in
`.kiro/specs/grandmas-tapes/` and must not be edited.

## Honesty rules

- The README states the mode limits: basic mode names 80 objects, detail
  mode (WebGPU only) writes full sentences.
- Never claim accuracy, medical, or mobility capabilities. It is a camera
  descriptor, not a navigation aid.
- Directions come from where the box is in the picture; this is not a distance
  or depth measurement. Never report metres or give navigation guidance.
- Say "working title" and "draft" while that is true.
- No real personal data in the repo.

## Safety text (must appear everywhere results are shown)

> Not a mobility aid. Do not use it to identify medication or cross streets.

Camera frames are never stored or sent.
