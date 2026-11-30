> **CANCELLED (team decision, 2026-11-30 22:02).** Grandma's Tapes will not be built: it does not fit the kit's focus on blind and low-vision users. The second app is `find-by-voice` (see `.kiro/specs/find-by-voice/`). This spec is kept unchanged below as a record of the plan.

# grandmas-tapes — Tasks

Each task is sized for one agent run. `→ REQ-GT-N` / `AC-GT-N` reference
requirements.md. `→ P-GT-N` reference correctness properties. Tests are
included in the same run as the code. Kit modules are imported from
`../../kit/`; do not reimplement them.

---

- [ ] 1. **Create `index.html` page skeleton**
  - Implement the full HTML structure from design.md §4: `<h1>`, status
    region (aria-live), Record/Stop buttons, elapsed counter, recording
    indicator, `<audio>` element, playback controls, transcript panel
    (`aria-label="Transcript"`), chapter list.
  - Playback region has a `tabindex="0"` container for arrow-key navigation.
  - Add `<script type="module" src="main.js">`.
  - Test (DOM snapshot): Record and Stop are `<button>` elements; Stop is
    disabled initially; transcript panel has `aria-label="Transcript"`;
    chapter list has `aria-label="Chapters"`.
  - → REQ-GT-1, REQ-GT-24, REQ-GT-32, AC-GT-29

- [ ] 2. **Create `store.js`: IndexedDB chapter store**
  - Implement `open()` creating DB `grandmas-tapes` v1 with the `chapters`
    object store (keyPath `id`, index on `index`).
  - Implement `putChapter`, `updateTitle`, `deleteChapter`, `getAllChapters`
    (sorted by `index` ascending), `nextIndex`.
  - Use `fake-indexeddb` in tests.
  - Test: `putChapter` then `getAllChapters` returns the chapter with all six
    fields present.
  - Test: `nextIndex` returns 1 on empty store, N+1 after N chapters.
  - Test: `deleteChapter` removes only the targeted record.
  - Test: chapters are returned ordered by `index` ascending regardless of
    insertion order.
  - → REQ-GT-15, REQ-GT-16, REQ-GT-17, REQ-GT-18, AC-GT-15, AC-GT-16,
    AC-GT-18

- [ ] 3. **Create `transcript.js`: pure title helpers**
  - Implement `deriveTitle(transcript)`: first sentence (text through the
    first `.`, `!`, `?`), trimmed, truncated to 80 chars; fallback first 80
    chars of the trimmed transcript.
  - Implement `validateTitle(raw)`: returns cleaned title or `null` for
    empty/whitespace-only input.
  - Property test P-GT-3: derived title length ≤ 80 for arbitrary transcripts
    up to 500 chars.
  - Property test P-GT-4: derived title is non-empty for arbitrary non-empty
    transcripts.
  - Unit tests: empty transcript, no sentence boundary, multiple sentences,
    boundary exactly at char 80.
  - → REQ-GT-7, P-GT-3, P-GT-4

- [ ] 4. **Create `recorder.js`: recording session**
  - Implement `start()`: request microphone via `kit/hear`, wrap the stream
    in `MediaRecorder`, begin collecting chunks, start elapsed timer.
  - Implement `stop()`: stop the recorder, resolve with the combined Blob.
  - Implement `isRecording()`.
  - Reject `start()` with `{code:'mic-denied'}` on `NotAllowedError`;
    `{code:'no-mic'}` on `NotFoundError`.
  - Test with a stubbed `getUserMedia` and a stub `MediaRecorder`: start/stop
    cycle returns a Blob assembled from chunks.
  - Test: `NotAllowedError` rejects with `code:'mic-denied'`; `NotFoundError`
    rejects with `code:'no-mic'`.
  - Test: elapsed timer updates the DOM during recording.
  - → REQ-GT-1, REQ-GT-2, REQ-GT-3, AC-GT-1

- [ ] 5. **Create `transcribe` flow in `transcript.js`**
  - Implement `transcribe(chapter, cb)`: call `kit/hear` on the chapter's
    audio, collect segment events, join text into the transcript.
  - On success: `deriveTitle` → `store.updateTitle(id, title)` → update
    transcript field → `cb.onComplete(chapter)`.
  - On model/transcription error: title becomes `Chapter ${chapter.index}` →
    `cb.onFail(reason)`.
  - Queue pending transcriptions while `kit/hear` init is still resolving.
  - Test: successful transcription calls `onComplete` with derived title and
    updated transcript; title persisted via `store.updateTitle`.
  - Test: `kit/hear` throwing during transcription calls `onFail`; title
    becomes "Chapter N"; audio record remains in the store.
  - → REQ-GT-6, REQ-GT-8, REQ-GT-9, REQ-GT-10, AC-GT-6, AC-GT-7, AC-GT-8,
    AC-GT-9, AC-GT-10

- [ ] 6. **Create `player.js`: audiobook playback**
  - Implement `init(chapters)`, `playPosition(position)`, `pause()`,
    `resume()`, `next()`, `previous()`, `refresh(chapters)`, `stop()`,
    `currentPosition()`.
  - `playPosition` sets the audio element's `src` to an object URL of the
    chapter blob, starts playback, and calls `kit/speak speak(chapter.title)`
    exactly once.
  - `next`/`previous` revoke the old object URL before creating the new one;
    no-ops at the list boundaries.
  - Listen to the audio element's `ended` event: auto-advance unless last
    chapter.
  - Test: `playPosition` sets `audio.src` and calls `speak(title)` once.
  - Test: `next` at the last chapter is a no-op; `previous` at the first is a
    no-op.
  - Test: firing `ended` on the audio element when not at the last chapter
    advances playback position.
  - Property test P-GT-6: rapid sequences of next/prev/play still produce
    exactly one `speak()` per started chapter.
  - → REQ-GT-24, REQ-GT-25, REQ-GT-26, REQ-GT-29, AC-GT-23, AC-GT-24,
    AC-GT-25, AC-GT-26, AC-GT-27, P-GT-6

- [ ] 7. **Create `ui.js`: confirm dialog and announce**
  - Implement `confirmDialog(message)` as an accessible modal: focus trap,
    Enter confirms, Escape cancels, `role="dialog"` with `aria-modal`.
  - Implement `announce(message)` writing into the page's aria-live region.
  - Test: `confirmDialog` resolves `true` on confirm button, `false` on
    cancel or Escape.
  - Test: `announce` sets the aria-live region content.
  - → REQ-GT-20, REQ-GT-22, REQ-GT-36, AC-GT-19, AC-GT-34

- [ ] 8. **Create `chapter-list.js`: rendering and per-chapter UI**
  - Implement `renderChapters(chapters, handlers)`: each chapter entry shows
    title input (pre-filled, maxlength 120), duration label, Delete button.
  - Implement `setChapterBusy(id, busy)`: toggles `aria-busy` and shows
    "Transcribing…" as the title while busy.
  - Wire title commit on Enter and blur: call `onTitleCommit(id, value)`.
  - Test: rendered entries show correct titles and order.
  - Test: `setChapterBusy(id, true)` sets `aria-busy` and title text
    "Transcribing…"; `(id, false)` restores.
  - Test: title input has `maxlength="120"`.
  - → REQ-GT-11, REQ-GT-14, REQ-GT-19, AC-GT-4, AC-GT-9, AC-GT-14, AC-GT-18

- [ ] 9. **Create `main.js`: app wiring**
  - Sequence: `kit/net install` → `detect()` → `store.open()` → `kit/hear
    init()` (background) → `kit/speak init()` → `getAllChapters` →
    `chapter-list.renderChapters` + `player.init`.
  - Handle Record click: `recorder.start()`; disable Record, enable Stop.
  - Handle Stop click: `recorder.stop()` → create chapter record (index =
    `store.nextIndex()`, title "Transcribing…") → `store.putChapter` →
    re-render list → start `transcribe` flow.
  - Handle title commit: `validateTitle`; valid → `store.updateTitle` +
    announce "Title saved"; invalid → restore previous title + announce
    "Title cannot be empty".
  - Handle delete: `ui.confirmDialog` → `store.deleteChapter` →
    `player.refresh` → announce "Chapter deleted".
  - Handle storage-unavailable: `store.open()` failure → announce; disable
    recording UI.
  - Property test P-GT-2: title is never empty after arbitrary edit
    sequences (validates UI restore path).
  - Test: record-stop cycle creates a chapter entry in pending state.
  - Test: title cleared and blurred restores previous title.
  - → REQ-GT-1, REQ-GT-3, REQ-GT-4, REQ-GT-5, REQ-GT-12, REQ-GT-13,
    REQ-GT-36, AC-GT-2, AC-GT-3, AC-GT-4, AC-GT-11, AC-GT-12, AC-GT-13,
    P-GT-2

- [ ] 10. **Delete flow and chapter order stability**
  - Test: clicking Delete opens the confirm dialog before any data removal.
  - Test: confirming removes the chapter from IndexedDB and the UI; cancelling
    leaves it unchanged.
  - Test: after deleting a middle chapter from three, surviving chapters keep
    their original indices and order.
  - Property test P-GT-1 and P-GT-5: arbitrary delete sequences preserve
    surviving indices and stable ordering.
  - → REQ-GT-20, REQ-GT-21, REQ-GT-22, REQ-GT-23, AC-GT-19, AC-GT-20,
    AC-GT-21, AC-GT-22, P-GT-1, P-GT-5

- [ ] 11. **Keyboard playback navigation and transcript panel**
  - Wire → / ← keydown on the playback region container to
    `player.next()` / `player.previous()`.
  - Transcript panel shows the current chapter's transcript; when empty,
    shows "No transcript available for this chapter."
  - Transcript scrolls to keep the active segment in view during playback
    (based on `hear:segment` timestamps).
  - Test: → key in the playback region advances chapter; ← returns.
  - Test: chapter with empty transcript shows the fallback message;
    chapter with transcript shows the text.
  - → REQ-GT-28, REQ-GT-30, REQ-GT-31, REQ-GT-35, AC-GT-28, AC-GT-30,
    AC-GT-31

- [ ] 12. **Demo content and fictional-content check**
  - Create `apps/grandmas-tapes/demo/` with two fictional demo chapters
    (static audio placeholders and transcripts) with clearly fictional names
    and events.
  - Demo chapters are bundled only when IndexedDB is empty and can be
    cleared by deleting them like any chapter.
  - Add a text-review checklist in the spec folder documenting the fictional
    nature of all demo content.
  - Test: demo chapter transcripts and titles pass a review asserting no
    real personal data (manual review recorded as checklist item).
  - → REQ-GT-33, AC-GT-32

- [ ] 13. **Accessibility audit and end-to-end integration test**
  - Run axe-core against the loaded page with chapters present; assert zero
    critical/serious violations.
  - Keyboard navigation test: Tab reaches Record, Stop, Play/Pause, Next,
    Previous, all Delete buttons, all title fields.
  - Integration test: record (stub) → stop → transcribe (stub) → verify
    chapter list, derived title, playback with `speak()` called once per
    chapter start, transcript shown.
  - → REQ-GT-34, REQ-GT-35, REQ-GT-36, AC-GT-33, AC-GT-35, AC-GT-34
