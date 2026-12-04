# Video script (under 3 minutes)

> Team draft, not Kiro. Indoor scenes only: no street, no traffic, no crossing (the apps are not a mobility aid). Every number below comes from `README.md`, `docs/kiro-build-log.md` or `docs/browser-check-haunted-mirror-2026-12-01.md`; if a number changes, change it here too. Lines marked **[check]** must be re-checked against the running apps on the day of recording.

**Length:** about 2:40. **Device:** a laptop with Chrome (the apps do not work reliably on an iPhone yet, so the video shows none). **Voice:** one calm narrator, English, a real recording (no synthetic copy of a voice), no name in the video. **Sound:** the apps' own spoken output is part of the story; record it from the device, not re-voiced.

| # | Time | Picture | Narration / sound |
|---|---|---|---|
| 1 | 0:00–0:12 | Dark living room. A phone-sized browser window on a laptop, camera pointed at a real couch with a remote control and a cup on it. Hand presses Enter. | App voice speaks its sentence, for example "A sofa in front of you and a cup to your left." **[check: use what the app really says in this room]** |
| 2 | 0:12–0:25 | Title card on black: **SpectreKit**. Under it: "Camera and voice never leave your device." | Narrator: "SpectreKit is a small kit for apps that see, hear and speak. For blind and low-vision people. Everything runs in the browser." |
| 3 | 0:25–0:45 | Screen recording: the browser's network counter on the page, "Since load: 0 requests", next to the Wi-Fi icon switched off. Page reloads, still works. | Narrator: "No account. No server. No tracking. After the first visit it works offline, and the counter on the page proves it: zero requests." |
| 4 | 0:45–1:15 | **Haunted Mirror.** Same room, camera moves slowly from the couch to a table with a cup and a bottle. Enter, sentence; Enter, next sentence. Text of each sentence fades in large on the picture. | App voice speaks two sentences **[check: record what it really says]**. Narrator: "Haunted Mirror says what is in front of the camera, and on which side. Press Enter, listen, press again." |
| 5 | 1:15–1:50 | **Find by Voice.** Same room. App asks first: "What are you looking for? …". The app ends its question with "Start now." User says "find my remote". The app says "One moment." and "Looking for remote.". While the camera pans: "Remote, to your left." Optional: guiding sound. | Narrator: "Find by Voice listens first. Say what you are looking for, in a short sentence. When the camera sees it, the app tells you where." **[check: record a real run; if a try is not understood, keep it in: the app asks once more]** |
| 6 | 1:50–2:05 | Screen reader on the Find by Voice page: the list of 80 objects, swiping through, choosing "remote". | Narrator: "If speaking does not work, pick the object from a list, with the screen reader. No typing." |
| 7 | 2:05–2:30 | Kiro on screen: `.kiro/specs` folders, a task list with ticks, the build log scrolling, a hook blocking a third-party URL in Kiro's JSON log. Numbers appear one by one. | Narrator: "We built it with Kiro, spec first. 95 logged Kiro runs. More than twelve hundred tests, green ten times in a row. Every Kiro mistake and every fix is in the build log." (Numbers final: run 95 was the last Kiro run.) |
| 8 | 2:30–2:40 | Honest numbers card: "Objects: 8 of 10 right, 1.3 s per picture on an Intel Core i5 laptop. Speech: 8 of 10 recorded sentences understood (one speaker, test on a Linux computer)." Then safety text in large type. | Narrator: "It is not perfect, and we say so. No blind or low-vision person has tested it yet." Safety text read out: "Not a mobility aid. Do not use it to identify medication or cross streets." |

## Lights Out scene (for the video, about 0:20, after scene 5)

> Team draft, not Kiro. Same rules as above: indoor only, no faces, no street. Record only after the threshold has been checked with the real object (build log run 85, task 18).

**Picture: split screen, two halves side by side, same length, cut together in sync.**

| Left half | Right half |
|---|---|
| The laptop screen, filmed or screen-recorded: Find by Voice, then fully black after **Lights Out**. Stays black until "Lights on." | A hand and a remote control at a table, filmed from the side at table height. The remote starts about 60 cm from the laptop camera, off to one side, held at a slant with the buttons to the camera; the hand moves it slowly towards the middle and closer, to about 30 cm (calculated from the threshold, not measured). |

**Sound:** the app's own output from the device, not re-voiced: "Lights out. Listen for the sound and the directions. Press Escape to stop.", the guiding sound (it beats faster as the remote gets central and larger in the picture), "Remote, to your left.", then the final tone, "Right in front of you." and "Lights on.". Record the sound directly from the device's audio, not through a room microphone.

**Text on screen (small, bottom):** "Headphones recommended: the guiding sound comes from the side of the object."

**Audio set-up for the recording:** wired headphones, or the laptop's built-in microphone as the input. Not Bluetooth headphones as the microphone: while the microphone is in use they switch to mono, and the guiding sound then cannot come from the side (seen in the team's listening test, 2 Dec). At the end, large for 2 s: "The screen was off the whole time."

**Who holds the remote:** a sighted team member with eyes covered, and the video says so in text on screen: "A sighted team member, eyes covered. Not yet tested by blind or low-vision people." No face in the picture; hands and table only.

**Narration (optional, one sentence):** "Lights Out turns the screen black. You find the remote by the sound and the directions alone."

**Do not:** speed up the clip without saying so on screen ("2× speed"); cut out a failed try without saying so; show the remote closer than the threshold would need and claim it as typical.

**Check before recording:** the numbers in the scene come from the build log (run 85) and the browser check; if the real-cup check changes the threshold, use what the build log says on the day.

## Left and right in the recordings

In scenes 1, 4 and 5 the laptop camera films the room, away from the person: switch **Camera faces me** off before recording. In the Lights Out scene the person sits in front of the camera: switch it on. A recording in which the app says the wrong side is not used. "In front of you" is the middle third of the picture: where the app should say left or right, the object must be clearly in the outer third.

Keep the objects clearly closer than 1.5 metres to the camera, about 50 to 80 cm (a planning value, not measured): on 4 Dec, in a test by one person with the built-in camera of a laptop, Find by Voice did not find a small object (an apple) from about 1.5 metres away. Try the distance before recording.

## Shots to record (checklist)

- [ ] **Fresh browser profile for every recording and live demo**, never one that had the apps before 3 Dec (finding F16: the change-over from an older offline copy is not reliable). The first visit needs the network once to download the models; then switch it off.
- [ ] A real couch with a remote control and a cup, warm lamp light, camera at chest height. Do not film the test picture used in the browser checks (two cats on a couch): it is a third-party photo from the COCO data set.
- [ ] Table with a cup and a bottle (two objects, one on each side).
- [ ] A real Find by Voice run with a real voice, including one "I did not catch that" if it happens.
- [ ] Offline reload with the Wi-Fi icon visible.
- [ ] Screen reader on the object list (VoiceOver), sound from the device.
- [ ] Kiro screens: specs, tasks, build log, the hook block in the JSON log.
- [ ] Lights Out split screen: black laptop screen next to hand and remote, sound from the device (see the Lights Out scene).

## Do not show

- Streets, traffic, crossings, medication, anything that suggests the app is a mobility or medical aid.
- People's faces or names, private rooms with personal items, screens with e-mail or chat.
- Numbers that are not in the build log or the browser check.
