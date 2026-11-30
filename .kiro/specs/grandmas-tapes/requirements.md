> **CANCELLED (team decision, 2026-11-30 22:02).** Grandma's Tapes will not be built: it does not fit the kit's focus on blind and low-vision users. The second app is `find-by-voice` (see `.kiro/specs/find-by-voice/`). This spec is kept unchanged below as a record of the plan.

# grandmas-tapes — Requirements

EARS notation is used throughout.
Acceptance criteria are numbered **AC-GT-N** and referenced in tasks.md.
This spec builds on `spectrekit-core`; kit modules are reused by name and
their requirements (REQ-1 – REQ-34) are not repeated here.
Export and import of data are explicitly out of scope for this version.

---

## 1. Recording a Chapter

**REQ-GT-1** When the user presses **Record**, the system SHALL request
microphone access via `kit/hear` and begin recording audio for a new chapter.

**REQ-GT-2** While recording, the system SHALL display a live elapsed-time counter
and a visual recording indicator (e.g. pulsing dot) so the user knows the
microphone is active.

**REQ-GT-3** When the user presses **Stop**, the system SHALL stop recording, save
the raw audio to IndexedDB, and begin transcription via `kit/hear`.

**REQ-GT-4** When recording is active, pressing **Stop** SHALL be the only
active primary action; the **Record** button SHALL be disabled.

**REQ-GT-5** The system SHALL allow multiple chapters to be recorded sequentially;
each recording session creates one chapter appended to the end of the chapter
list.

**Acceptance criteria**

- AC-GT-1: Pressing Record calls `kit/hear start()` and displays an elapsed
  timer starting at 0:00.
- AC-GT-2: While recording, the Record button has `disabled` attribute and the
  Stop button is enabled.
- AC-GT-3: Pressing Stop calls `kit/hear stop()` and the audio blob is written
  to IndexedDB before transcription begins.
- AC-GT-4: After Stop, a new chapter entry appears in the chapter list in the
  pending state.
- AC-GT-5: Recording a second chapter appends it after the first; order is
  stable.

---

## 2. Transcription

**REQ-GT-6** When recording stops, the system SHALL pass the audio to `kit/hear`
for on-device transcription and display the resulting text as the chapter
transcript.

**REQ-GT-7** When transcription succeeds, the system SHALL derive the chapter
title from the first sentence of the transcript: the text up to and including
the first `.`, `!`, or `?`, trimmed, with a maximum of 80 characters. If no
sentence boundary exists, use the first 80 characters.

**REQ-GT-8** When transcription fails for any reason, the system SHALL keep the
chapter with its audio and assign the title **"Chapter N"** where N is the
one-based chapter index.

**REQ-GT-9** While transcription is in progress, the system SHALL display a
progress indicator for that chapter and the chapter title area SHALL show
**"Transcribing…"**.

**REQ-GT-10** The system SHALL never send audio data to any remote endpoint;
transcription is on-device via `kit/hear` only (enforced by `kit/net`
counter).

**Acceptance criteria**

- AC-GT-6: After successful transcription, the chapter transcript area shows the
  full transcription text.
- AC-GT-7: The auto-derived title is the text up to the first sentence boundary,
  trimmed, max 80 characters.
- AC-GT-8: When `kit/hear` emits an error during transcription, the chapter title
  becomes "Chapter N" and the transcript area shows an error notice.
- AC-GT-9: While transcription is in progress, the chapter entry has
  `aria-busy="true"` and the title reads "Transcribing…".
- AC-GT-10: `kit/net getTotals().requestCount` does not increase during or after
  transcription when models are cached.

---

## 3. Chapter Title Editing

**REQ-GT-11** Each chapter SHALL have an editable title field. The auto-derived
title (or fallback "Chapter N") is pre-filled and the user may change it.

**REQ-GT-12** When the user edits a chapter title and commits (blur or Enter),
the system SHALL save the new title to IndexedDB immediately.

**REQ-GT-13** A chapter title SHALL never be empty. If the user clears the field
and blurs, the system SHALL restore the previous non-empty title and announce
the restoration via `aria-live`.

**REQ-GT-14** The title field SHALL have a maximum length of 120 characters;
input beyond 120 characters SHALL be rejected.

**Acceptance criteria**

- AC-GT-11: Editing a title and pressing Enter persists the new title to
  IndexedDB (verify by reading back the stored chapter).
- AC-GT-12: Editing a title and blurring persists the new title to IndexedDB.
- AC-GT-13: Clearing a title and blurring restores the previous title; the
  field value is never an empty string.
- AC-GT-14: Attempting to type beyond 120 characters leaves the field at 120
  characters.

---

## 4. Chapter List and Storage

**REQ-GT-15** All chapters SHALL be stored in IndexedDB only, in an object store
named `chapters`, with no copies in `localStorage`, `sessionStorage`, or
remote storage.

**REQ-GT-16** Each chapter record in IndexedDB SHALL contain:
`{ id, index, title, audioBlob, transcript, createdAt }`.

**REQ-GT-17** When the app loads, the system SHALL read all chapters from
IndexedDB and render them in ascending index order.

**REQ-GT-18** Chapter indices SHALL be stable 1-based integers assigned at
creation time and SHALL NOT be reassigned when other chapters are deleted.

**REQ-GT-19** The chapter list view SHALL show each chapter's title, duration
(derived from the audio blob), and a **Delete** button.

**Acceptance criteria**

- AC-GT-15: After recording two chapters and reloading the page, both chapters
  are restored from IndexedDB in the original order.
- AC-GT-16: Each stored chapter record contains all six fields: `id`, `index`,
  `title`, `audioBlob`, `transcript`, `createdAt`.
- AC-GT-17: Deleting chapter 1 (index 1) leaves chapter 2 (index 2) with its
  original index; the remaining chapter is listed first.
- AC-GT-18: The chapter list is sorted by `index` ascending at all times.

---

## 5. Deleting a Chapter

**REQ-GT-20** When the user clicks the **Delete** button for a chapter, the
system SHALL show a confirmation dialog before deleting.

**REQ-GT-21** When the user confirms deletion, the system SHALL remove the
chapter record (including audioBlob) from IndexedDB and remove it from the
chapter list.

**REQ-GT-22** When the user cancels deletion, the chapter SHALL remain unchanged.

**REQ-GT-23** Deletion SHALL NOT renumber surviving chapters; their `index`
values remain as assigned.

**Acceptance criteria**

- AC-GT-19: Clicking Delete opens a confirmation dialog before any data is
  removed.
- AC-GT-20: Confirming deletion removes the chapter from IndexedDB and the UI.
- AC-GT-21: Cancelling deletion leaves the chapter unchanged in both IndexedDB
  and the UI.
- AC-GT-22: After deleting chapter with index 2 from a three-chapter list,
  indices 1 and 3 are unchanged.

---

## 6. Audiobook Playback

**REQ-GT-24** The system SHALL provide playback controls for the audiobook:
**Play/Pause**, **Next chapter**, and **Previous chapter**.

**REQ-GT-25** When playback reaches the end of a chapter, the system SHALL
automatically advance to the next chapter and continue playing; at the last
chapter it SHALL stop.

**REQ-GT-26** When a chapter starts playing, the system SHALL announce its title
via `kit/speak` so users know which chapter is active.

**REQ-GT-27** While a chapter is playing, the system SHALL display the chapter
transcript in a reading-along transcript panel, scrolling to keep the current
segment in view.

**REQ-GT-28** The **Next chapter** keyboard shortcut SHALL be **→** (Right Arrow)
when the playback region has focus; **Previous chapter** SHALL be **←** (Left
Arrow).

**REQ-GT-29** Audio playback SHALL use the browser's native `<audio>` element
with the blob URL of the stored audio; no re-encoding is performed.

**Acceptance criteria**

- AC-GT-23: Pressing Play starts audio playback of the current chapter from its
  beginning.
- AC-GT-24: Pressing Next chapter (button or → key) stops current audio and
  starts the next chapter from the beginning.
- AC-GT-25: Pressing Previous chapter (button or ← key) stops current audio and
  starts the previous chapter from the beginning.
- AC-GT-26: When a chapter begins playing, `kit/speak speak()` is called with
  the chapter title.
- AC-GT-27: When the last chapter ends, playback stops and no chapter auto-advances.
- AC-GT-28: The transcript panel scrolls to keep the active segment visible
  during playback.

---

## 7. Transcript Display

**REQ-GT-30** When a chapter transcript is available, the system SHALL display it
in a scrollable text panel below the playback controls.

**REQ-GT-31** When no transcript is available (transcription failed), the system
SHALL display the message **"No transcript available for this chapter."** in
place of the transcript text.

**REQ-GT-32** The transcript panel SHALL be readable by screen readers via a
labelled region; the label SHALL be **"Transcript"**.

**Acceptance criteria**

- AC-GT-29: The transcript region has `aria-label="Transcript"` or is labelled
  via `aria-labelledby`.
- AC-GT-30: When transcription failed, the transcript panel shows "No transcript
  available for this chapter."
- AC-GT-31: Transcript text is not empty when transcription succeeded.

---

## 8. Demo Content

**REQ-GT-33** Any pre-loaded demo chapters bundled with the app SHALL use
entirely fictional content: fictional names, fictional places, fictional events.
No real personal data SHALL appear in demo content or the repository.

**Acceptance criteria**

- AC-GT-32: Demo chapter titles and transcripts contain no real person names,
  real addresses, or real phone numbers (verified by text review).

---

## 9. Accessibility Baseline

**REQ-GT-34** All interactive controls SHALL have accessible names via visible
label, `aria-label`, or `aria-labelledby`.

**REQ-GT-35** The page SHALL be fully operable by keyboard: Tab order covers all
controls; Enter/Space activates buttons; ←/→ navigate chapters in the
playback region.

**REQ-GT-36** State changes (chapter added, chapter deleted, playback chapter
changed) SHALL be announced via `aria-live` regions.

**Acceptance criteria**

- AC-GT-33: An axe-core audit on the loaded page reports zero critical or serious
  violations.
- AC-GT-34: Chapter added, deleted, and playback-chapter-changed events each
  produce an aria-live announcement.
- AC-GT-35: Keyboard-only navigation reaches: Record, Stop, Play/Pause, Next,
  Previous, all Delete buttons, all title fields.

---

## Correctness Properties (for fast-check)

| # | Property | fast-check strategy |
|---|---|---|
| P-GT-1 | Chapter order (by index) is stable after any sequence of deletes | `fc.array(fc.nat({max:10}))` as delete-index sequence applied to a list of N chapters |
| P-GT-2 | A chapter title is never an empty string after any edit sequence | `fc.array(fc.string())` applied as successive title edits including empty string |
| P-GT-3 | Auto-derived title is at most 80 characters for any transcript | `fc.string({maxLength:500})` as transcript input |
| P-GT-4 | Auto-derived title is never empty even when transcript is whitespace-only | `fc.string()` filtered to whitespace |
| P-GT-5 | Deleting chapter at index K does not change index values of surviving chapters | `fc.nat({max:20})` as K in a list of N chapters |
| P-GT-6 | `kit/speak speak()` is called exactly once per chapter playback start regardless of rapid Next/Previous presses | `fc.array(fc.constantFrom('next','prev','play'))` as action sequence |
