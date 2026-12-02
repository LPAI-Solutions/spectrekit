# Video script (draft, under 3 minutes)

> Team draft, not Kiro. Indoor scenes only: no street, no traffic, no crossing (the apps are not a mobility aid). Every number below comes from `README.md`, `docs/kiro-build-log.md` or `docs/browser-check-haunted-mirror-2026-12-01.md`; if a number changes, change it here too. Lines marked **[check]** must be re-checked against the running apps on the day of recording.

**Length:** about 2:40. **Voice:** one calm narrator, English. **Sound:** the apps' own spoken output is part of the story; record it from the device, not re-voiced.

| # | Time | Picture | Narration / sound |
|---|---|---|---|
| 1 | 0:00–0:12 | Dark living room. A phone-sized browser window on a laptop, camera pointed at a real couch with a remote control and a cup on it. Hand presses Enter. | App voice speaks its sentence, for example "A sofa in front of you and a cup to your left." **[check: use what the app really says in this room]** |
| 2 | 0:12–0:25 | Title card on black: **SpectreKit**. Under it: "Camera and voice never leave your device." | Narrator: "SpectreKit is a small kit for apps that see, hear and speak. For blind and low-vision people. Everything runs in the browser." |
| 3 | 0:25–0:45 | Screen recording: the browser's network counter on the page, "Since load: 0 requests", next to the Wi-Fi icon switched off. Page reloads, still works. | Narrator: "No account. No server. No tracking. After the first visit it works offline, and the counter on the page proves it: zero requests." |
| 4 | 0:45–1:15 | **Haunted Mirror.** Same room, camera moves slowly from the couch to a table with a cup and a bottle. Enter, sentence; Enter, next sentence. Text of each sentence fades in large on the picture. | App voice speaks two sentences **[check: record what it really says]**. Narrator: "Haunted Mirror says what is in front of the camera, and on which side. Press Enter, listen, press again." |
| 5 | 1:15–1:50 | **Find by Voice.** Same room. User says "find my remote". App: "Say what you are looking for…" first, then while the camera pans: "Remote, to your left." Optional: guiding sound. | Narrator: "Find by Voice listens first. Say what you are looking for in a short sentence. When the camera sees it, the app tells you where." **[check: record a real run; if a try is not understood, keep it in: the app asks once more]** |
| 6 | 1:50–2:05 | Screen reader on the Find by Voice page: the list of 80 objects, swiping through, choosing "cup". | Narrator: "If speaking does not work, pick the object from a list, with the screen reader. No typing." |
| 7 | 2:05–2:30 | Kiro on screen: `.kiro/specs` folders, a task list with ticks, the build log scrolling, a hook blocking a third-party URL in Kiro's JSON log. Numbers appear one by one. | Narrator: "We built it with Kiro, spec first. 84 logged Kiro runs. 946 tests, green ten times in a row. Every Kiro mistake and every fix is in the build log." **[check: update numbers before recording]** |
| 8 | 2:30–2:40 | Honest numbers card: "Objects: 8 of 10 right, 1.3 s per picture on an Intel Core i5 laptop. Speech: 13 of 20 short sentences understood (one speaker)." Then safety text in large type. | Narrator: "It is not perfect, and we say so." Safety text read out: "Not a mobility aid. Do not use it to identify medication or cross streets." |

## Shots to record (checklist)

- [ ] A real couch with a remote control and a cup, warm lamp light, camera at chest height. Do not film the test picture used in the browser checks (two cats on a couch): it is a third-party photo from the COCO data set.
- [ ] Table with a cup and a bottle (two objects, one on each side).
- [ ] A real Find by Voice run with a real voice, including one "I did not catch that" if it happens.
- [ ] Offline reload with the Wi-Fi icon visible.
- [ ] Screen reader on the object list (VoiceOver), sound from the device.
- [ ] Kiro screens: specs, tasks, build log, the hook block in the JSON log.

## Do not show

- Streets, traffic, crossings, medication, anything that suggests the app is a mobility or medical aid.
- People's faces or names, private rooms with personal items, screens with e-mail or chat.
- Numbers that are not in the build log or the browser check.
