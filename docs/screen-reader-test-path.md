# Screen reader test path (NVDA and VoiceOver)

> Written by our team with our own AI assistant, not by Kiro. Run it on each app once it is built, and log the result with date, device, browser and screen reader version in the table at the end. A step passes only if a person heard it; "the code has an aria-live region" is not a pass.

## Before you start

| Setup | Windows | macOS | iOS |
|---|---|---|---|
| Screen reader | NVDA (current version, free) | VoiceOver (Cmd + F5) | VoiceOver (Settings, Accessibility) |
| Browser | Chrome or Firefox | Safari and Chrome | Safari |
| Speech output of the app | on | on | on |

Turn off the monitor or close your eyes for steps 3 to 9. Use only the keyboard (or swipe gestures on iOS). Clear the site data first so the first-visit download is part of the test.

## Haunted Mirror

1. **Open the page.** The screen reader reads the page title and the single heading. Pass: you know which app you are in.
2. **Safety text.** Read through the page with the arrow keys (NVDA: down arrow; VoiceOver: VO + right arrow). Pass: you hear "Not a mobility aid. Do not use it to identify medication or cross streets." before the camera starts.
3. **Focus.** Without pressing Tab, the focus is on the **Describe** button. Pass: the screen reader says "Describe, button".
4. **Camera permission.** Press Enter. The browser asks for the camera. Pass: the explanation before the request told you what will be asked and why; the browser dialog can be answered by keyboard.
5. **Loading.** The models load after the first key press. Pass: you hear "Loading the vision model. The first time takes up to a minute.", then "Still loading." while it takes longer, and then the description. There is no separate "ready" message. You never wait in silence for more than 10 seconds without knowing why.
6. **Describe.** Point the camera at a table with a cup. If the laptop is turned to the room, first Tab to "Camera faces me" and switch it off with Space. Press Enter. Pass: the side is correct, and you hear the sentence once from the app voice, and the screen reader reads the same sentence from the live region. They must not talk over each other in a way that makes either one unclear. Note what you heard.
7. **Space.** Press Space on the Describe button. Pass: same as step 6.
8. **Nothing found.** Point the camera at a blank wall. Pass: you hear a clear "nothing recognised" message, not silence.
9. **Speech toggle.** Find the "Speak results" switch with Tab, turn it off. Press Describe. Pass: no app voice, but the screen reader still reads the sentence.
10. **Detail (WebGPU only).** Tab to **Detail**. Pass: with WebGPU the button is read with its download size, "Detail (357 MB)", before you press it. On a device without WebGPU there is no Detail button.
11. **Network counter.** Tab to the counter at the end of the page. Pass: it is read as text, for example "Since load: 0 requests".
12. **Offline.** Turn off Wi-Fi, reload. Pass: the page loads and step 6 works.

## Find by Voice

1. **Open the page.** Pass: title and heading tell you which app it is; the safety text is readable as in Haunted Mirror step 2.
2. **Focus.** Pass: the focus is on **Find**, read as "Find, button".
3. **Microphone and camera.** Press Enter. Pass: the explanation before the requests says that sound and picture stay on the device; both browser dialogs can be answered by keyboard.
4. **Ask.** When the prompt has ended with "Start now.", say "Find my remote". Pass: you hear "One moment.", then the app repeats what it is looking for ("Looking for remote.") in voice and in the live region.
5. **Found.** "Camera faces me" must be on when the camera points at you and off when it points at the room. Keep the remote nearby, clearly closer than 1.5 metres (a small object at that distance was not found in our test on 4 Dec). Turn the camera slowly until the remote is in view. Pass: you hear "Remote, to your left" (or front, or right), and the side is correct ("in front of you" is the middle third of the picture). Move the camera; the side is said again only when it changes, not every second.
6. **Unknown word.** Start again and say "Find my keys". Pass: "I do not know that one." The app does not pretend to search.
7. **Unsure match.** Say a word that sounds close to two objects, or speak unclearly. Pass: the app asks back ("Did you mean cup?") and you can answer by voice or with a key.
8. **Cancel.** During a search press Escape, then try again and say "stop". Pass: the search stops at once, with a short confirmation.
9. **Time limit.** Search for something that is not in the room. Pass: after the time limit you hear "I could not see it yet. Try turning slowly."
10. **No sound only.** Pass: every message you heard from the app voice is also in the live region, and nothing is shown only by colour.
11. **Offline.** Turn off Wi-Fi, reload, repeat step 4 and 5. Pass: it still works.
12. **Guiding sound (optional, only if built).** With headphones, search for the remote and move the camera. Pass: the sound comes from the side where the remote is, beats faster as the remote gets central, ends with a final tone and "Right in front of you."; there is no sound while the remote is out of view; the switch turns it off; with "Speak results" off it is silent.

## Log

| Date | App | Device, OS | Browser | Screen reader + version | Steps passed | Notes | Tester |
|---|---|---|---|---|---|---|---|
| | | | | | | | |
