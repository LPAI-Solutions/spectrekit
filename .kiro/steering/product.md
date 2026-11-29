---
inclusion: always
---

# Product

SpectreKit is a browser-only template for hearing, seeing and speaking AI.
Camera and voice never leave the device. One-time model download (~210 MB)
from Hugging Face, then fully offline.

## Purpose

Show that assistive vision and voice AI can run with zero cloud dependency
and zero telemetry, in plain web technology anyone can fork.

## Users

- Blind and low-vision people using Haunted Mirror to know what is in front
  of the camera ("A cup. To your left.").
- Families recording elders' spoken stories with Grandma's Tapes and turning
  them into chaptered audiobooks.
- Developers who fork the kit to build their own on-device apps.

## Two apps, one kit

- `apps/haunted-mirror/`: describes camera view, with side (left/center/right).
- `apps/grandmas-tapes/`: records, transcribes, and builds a chaptered
  audiobook. Local playback only.

## Honesty rules

- The README states the mode limits: basic mode names 80 objects, detail
  mode (WebGPU only) writes full sentences.
- Never claim accuracy, medical, or mobility capabilities. It is a camera
  descriptor, not a navigation aid.
- Say "working title" and "draft" while that is true.
- Demo content in Grandma's Tapes is fictional; no real personal data.

## Safety text (must appear everywhere results are shown)

> Not a mobility aid. Do not use it to identify medication or cross streets.

Camera frames are never stored or sent.
