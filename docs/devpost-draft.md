# Devpost text (draft)

> Written by our team with our own AI assistant, not by Kiro. Category: **Skeleton Crew**. Numbers as of 4 Dec; the last Kiro run was 95 (3 Dec), later changes were made by our team with our own AI assistant, outside Kiro, and are listed in `docs/NOT-BUILT-BY-KIRO.md`.

## Name

SpectreKit: Haunted Mirror and Find by Voice

## Tagline

A small kit that sees, hears and speaks, for blind and low-vision people. Your camera and your voice never leave your device.

## In short (first screen)

- **Measured on a weak laptop** (Intel Core i5, 8 GB, Chrome): 8 of 10 test pictures right at 1.34 s per picture; 0 network requests after an offline reload. The first visit to Haunted Mirror downloads 53.2 MB; we have not timed the first sentence with the current version.
- **Property-based tests:** each of the 35 numbered correctness properties in the specs of the kit and the two apps has a fast-check test. 1316 tests in total, 78 of them property tests, green 10 times in a row.
- **Exactly how we used Kiro:** 95 headless Kiro CLI runs, each logged with time and credits (430.27 in total), every Kiro mistake with its fix. The last fixes (speech model, object list, shorter question, left and right on laptops) were made by our team with our own AI assistant, outside Kiro, and are marked as such.

## Inspiration

Many apps that describe the world for blind people send the camera picture to a server. That means an account, a connection, and somebody else's computer looking into your kitchen. In 2020 an estimated 43.3 million people were blind (The Lancet Global Health, 2021). We wanted to show that the useful part can run in the browser, on the device, with nothing sent anywhere.

## What it does

SpectreKit is a skeleton with three blocks: **see**, **hear** and **speak**. We built two different apps from the same blocks.

- **Haunted Mirror** looks once when you press Enter and says what is in front of you and on which side: "A cup to your left and a chair in front of you." With WebGPU, a detail button gives a full sentence.
- **Find by Voice** listens first. You say "find my remote". The app watches through the camera and tells you as soon as it sees the remote: "Remote, to your left." If it does not know a word, it says so: "I do not know that one." An optional guiding sound comes from the side where the remote is and beats faster as the remote moves to the centre of the picture, with a final tone and "Right in front of you." It uses plain Web Audio, no extra download. An optional **Lights Out** mode turns the screen black during the search, so you find the remote by the spoken directions and the sound alone; the screen comes back when the remote is right in front of you. The point: the app never needed the screen.

No blind or low-vision person has tested the apps yet; so far only the team has.

No account, no server, no tracking. There is a network counter on the page. After the first visit the apps work offline, and after an offline reload with Wi-Fi switched off the counter shows "Since load: 0 requests" (checked for both apps in Chrome). It counts the page's own fetch requests, not files that the offline copy or the browser's model cache answers; if the computer is connected but has no internet, it shows the one 404 request for an optional model file.

**Not a mobility aid. Do not use it to identify medication or cross streets.**

## How we built it

With Kiro CLI, headless, on a Linux box without a screen. Kiro wrote the steering files first, then one spec for the kit and one for each app. A build run usually got one task from a spec, or one finding from our checks to fix. The 35 numbered correctness properties in the specs became fast-check tests. Two hooks block every write that adds a third-party URL to the kit or the apps, or a secret; we proved that from Kiro's own JSON log. A third hook adds the model size table to each prompt. Two more only remind: Kiro CLI does not pass their output to the model, so our own AI assistant runs the tests after every run. It also wrote the prompts, checked the apps in the browser, wrote most of these texts and made the changes after the last Kiro run, outside Kiro. It is not part of the apps. When you use them, recognition and speech run on your device and no online AI service is involved; the browser only downloads the models once, before their first use. Every run and every credit is in our build log: 95 runs and 430.27 credits.

Under the hood: plain ES modules, no framework, no bundler. Transformers.js runs D-FINE (Apache-2.0) for objects, Whisper tiny.en (Apache-2.0) for speech, with Moonshine tiny (MIT) as the fallback, and Florence-2 (MIT) for detail mode (WebGPU only; about 36 s per description on our Intel laptop). Speech output uses the voices on the device.

## Challenges we ran into

- **Speed on an old laptop.** Our first object model needed 13 seconds per picture on an Intel MacBook. The fastest one we found was AGPL-licensed, so we did not use it. We measured the free alternatives on ten test pictures and picked D-FINE small: 8 of 10 right, 1.3 s per picture on that laptop.
- **Kiro's first hooks never ran.** The agent had no tools, so the model printed a fake tool call and said the hook had fired. We only saw it in the JSON log. Kiro wrote a bugfix spec for its own mistake and fixed it.
- **One stray request when offline.** The model library still asked our own server for an optional file. Kiro added a small module that answers that request locally. Measured afterwards: zero requests.

- **iPhone.** Find by Voice does not work reliably on an iPhone. In our tests on 3 Dec (Safari and Firefox on iOS) speech output and the microphone failed. The fixes we tried are not in this version, so we say it plainly: test it in Chrome on a laptop, which is where it works for us.
- **Speech recognition.** The day before the deadline, our first speech model (Moonshine tiny) returned empty text for clear sentences. We compared models on ten recorded sentences from one speaker, in the app's recording format: Moonshine understood 4 of 10, Whisper tiny.en 8 of 10. On 60 sentences spoken by three synthetic voices it was 40 against 54. Our team switched with our own AI assistant, outside Kiro, after the last Kiro run, and says so in the repository. Neither number is a general hit rate. So Find by Voice does not take free text. It matches what it hears against the 80 object names and asks back when it is not sure.
- **Left and right, wrong on the last day.** All tests were green, and the app told a person with a bottle in the left hand: "to your right". Many laptop webcams do not report which way they point, and our code assumed they point away from the user. The test had the same wrong assumption in it. Now one rule serves the voice, the guiding sound and both apps, and a checkbox, "Camera faces me", covers the case where you turn the laptop to the room. The same person held something in the middle and heard "right": "in front of you" covered only the middle fifth of the picture. It is now the middle third. In the next test the directions came late: the person had already moved the object. Old directions were waiting in the speech queue, and a single picture was enough for a new one. Now a side must show in two pictures in a row, and a newer direction replaces the ones that wait. After that, the same person tried the middle, the right and the left again, and the app said them correctly.
- **Only for things nearby.** On 4 Dec, in a test by one person with the built-in camera of a laptop, Find by Voice did not find a small object (an apple) from about 1.5 metres away. That is one observation, not a measured range; it depends on the camera, the size of the object and the light.
- **Waiting time.** Find by Voice is slow compared with a conversation: the spoken question, five seconds of listening, then the recognition on the device. The one person on our team who tried it on a laptop on the last day said so too. So we shortened it (by our team with our own AI assistant, outside Kiro): from the second search on the same page, the app asks a shorter question and skips the loading message when the model is ready quickly. By calculation this saves about 7 seconds; it is still not fast. Choosing from the list is the shorter way.

## Accomplishments that we're proud of

- 1316 tests, green ten times in a row, with a fast-check test for each numbered correctness property in the specs.
- After the first visit both apps reload and work with the network switched off, and the counter on the page shows 0 requests.
- An honest log: every Kiro run, every credit, and every mistake with its fix.

## What we learned

Read the log, not the summary. Run the tests yourself, many times. A spec makes an AI agent's work small enough to check.

## What's next for SpectreKit

Tests with blind users, more languages, and a third app from the same three blocks. Directions that name a place, such as "in your left hand" or "on the table", are not possible yet; today the apps only say left, in front or right.

## Built with

kiro, kiro-cli, javascript, transformers.js, onnx-runtime-web, webgpu, d-fine, whisper, moonshine, florence-2, fast-check, node.js

## Links

- Repository: https://github.com/LPAI-Solutions/spectrekit
- Demo: https://lpai-solutions.github.io/spectrekit/ (Chrome on a laptop or desktop)
- Video: https://youtu.be/XRU7qLoCtco
