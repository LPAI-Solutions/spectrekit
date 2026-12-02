# Devpost text (draft)

> Draft by the team, not by Kiro. Category: **Skeleton Crew**. Lines marked **[when built]** must be checked against the running apps and the video before we submit; if a line is not true by then, it goes.

## Name

SpectreKit: Haunted Mirror and Find by Voice (working titles)

## Tagline

A small kit that sees, hears and speaks, for blind people. Your camera and your voice never leave your device.

## In short (first screen)

- **Measured on a weak laptop** (Intel Core i5, 8 GB, Chrome): first spoken sentence 39.9 s after opening the page on a 10 Mbit/s line; 8 of 10 test pictures right at 1.34 s per picture; 0 network requests once loaded.
- **Property-based tests:** every rule in the Kiro spec is a fast-check property. 871 tests, 60 properties, green 10 times in a row.
- **Exactly how we used Kiro:** 79 headless Kiro CLI runs, each logged with time and credits (273.72 in total), every Kiro mistake with its fix. **[update after the last run]**

## Inspiration

Many apps that describe the world for blind people send the camera picture to a server. That means an account, a connection, and somebody else's computer looking into your kitchen. In 2020 an estimated 43.3 million people were blind (The Lancet Global Health, 2021). We wanted to show that the useful part can run in the browser, on the device, with nothing sent anywhere.

## What it does

SpectreKit is a skeleton with three blocks: **see**, **hear** and **speak**. We built two different apps from the same blocks.

- **Haunted Mirror** looks once when you press Enter and says what is in front of you and on which side: "A cup to your left and a chair in front of you." With WebGPU, a detail button gives a full sentence.
- **Find by Voice** listens first. You say "find my cup". The app watches through the camera and tells you as soon as it sees the cup: "Cup, to your left." If it does not know a word, it says so: "I do not know that one." **[when built]** An optional guiding sound comes from the side where the cup is and beats faster as the cup moves to the centre of the picture, with a final tone and "Right in front of you." It uses plain Web Audio, no extra download. **[when built]** An optional **Lights Out** mode turns the screen black during the search, so you find the cup by the spoken directions and the sound alone; the screen comes back when the cup is right in front of you. The point: the app never needed the screen.

No account, no server, no tracking. A network counter on the page shows every request; after the first load it stays at zero, and the apps work offline (checked for both apps in Chrome).

**Not a mobility aid. Do not use it to identify medication or cross streets.**

## How we built it

With Kiro CLI, headless, on a Linux box without a screen. Kiro wrote the steering files first, then one spec for the kit and one for each app. Every build run got exactly one task from the spec, and every property in the spec became a fast-check test. Five hooks check every file Kiro writes: two of them block third-party URLs and secrets, and we proved that from Kiro's own JSON log. Every run and every credit is in our build log: 43 runs and 90.16 credits so far. **[update after the last run]**

Under the hood: plain ES modules, no framework, no bundler. Transformers.js runs D-FINE (Apache-2.0) for objects, Moonshine (MIT) for speech, and Florence-2 (MIT) for detail mode **[when built]**. Speech output uses the voices on the device.

## Challenges we ran into

- **Speed on an old laptop.** Our first object model needed 13 seconds per picture on an Intel MacBook. The fastest one we found was AGPL-licensed, so we did not use it. We measured the free alternatives on ten test pictures and picked D-FINE small: 8 of 10 right, 1.3 s per picture on that laptop.
- **Kiro's first hooks never ran.** The agent had no tools, so the model printed a fake tool call and said the hook had fired. We only saw it in the JSON log. Kiro wrote a bugfix spec for its own mistake and fixed it.
- **One stray request when offline.** The model library still asked our own server for an optional file. Kiro added a small module that answers that request locally. Measured afterwards: zero requests.

- **Speech recognition.** 29.5 % word error rate on ten read sentences (moonshine-tiny, laptop microphone). So Find by Voice does not take free text. It matches what it hears against the 80 object names and asks back when it is not sure.

## Accomplishments that we're proud of

- 871 tests, green ten times in a row, with fast-check properties for every rule in the spec.
- A first spoken sentence 40 seconds after opening the page on a 10 Mbit/s line, from a fresh browser, with the download included.
- An honest log: every Kiro run, every credit, and every mistake with its fix.

## What we learned

Read the log, not the summary. Run the tests yourself, many times. A spec makes an AI agent's work small enough to check.

## What's next for SpectreKit

Tests with blind users, more languages, and a third app from the same three blocks.

## Built with

kiro, kiro-cli, javascript, transformers.js, onnx-runtime-web, webgpu, d-fine, moonshine, florence-2, fast-check, node.js

## Links

- Repository: **[when public]**
- Demo: **[when hosted]**
- Video: **[when on YouTube]**
