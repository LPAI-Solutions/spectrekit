> **CANCELLED (team decision, 2026-11-30 22:02).** Grandma's Tapes will not be built: it does not fit the kit's focus on blind and low-vision users. The second app is `find-by-voice` (see `.kiro/specs/find-by-voice/`). This spec is kept unchanged below as a record of the plan.

# grandmas-tapes — Design

Plain ES modules, no bundler, no framework. The app composes kit blocks; it
does not talk to models directly. All kit modules are imported by name from
`../../kit/`; their internals are not repeated here.

---

## 1. Module Map

```
apps/grandmas-tapes/
├── index.html          # single HTML page
├── main.js             # app entry: wires kit blocks, chapter store, player
├── recorder.js         # Record/Stop flow, elapsed timer, MediaRecorder wrap
├── store.js             # IndexedDB chapter store (chapters object store)
├── transcript.js        # transcription flow + title derivation (pure helpers)
├── player.js            # audiobook playback, next/prev, audio element control
├── chapter-list.js      # renders chapter list, binds delete + title edit
├── ui.js                # shared DOM helpers: aria-live, confirm dialog
└── styles.css           # layout and visual styles only; no logic
```

Kit blocks consumed (not modified):

```
kit/hear/index.js
kit/speak/index.js
kit/net/index.js
kit/detect/index.js      # for localVoicesAvailable, passed to kit/speak
```

Note: `kit/see` is not used by grandmas-tapes.

---

## 2. Data Shapes

### 2.1 Chapter (IndexedDB record, object store `chapters`)

```js
/**
 * @typedef {Object} Chapter
 * @property {string}  id          - crypto.randomUUID(), primary key
 * @property {number}  index       - stable 1-based integer, set at creation
 * @property {string}  title       - never empty; auto-derived or user-edited
 * @property {Blob}    audioBlob   - original recorded audio, WebM/Opus
 * @property {string}  transcript  - full transcription text, '' when failed
 * @property {number}  createdAt   - Date.now()
 */
```

### 2.2 Recording session (module state in `recorder.js`)

```js
/**
 * @typedef {Object} RecordingSession
 * @property {MediaRecorder}  recorder
 * @property {number}         startedAt   - performance.now()
 * @property {number}         elapsedTimerId
 * @property {Array<Blob>}    chunks      - collected during ondataavailable
 */
```

### 2.3 Playback state (module state in `player.js`)

```js
/**
 * @typedef {Object} PlaybackState
 * @property {Chapter[]|null} chapters     - current ordered chapter list
 * @property {number}         currentIndex  - index into chapters, -1 when stopped
 * @property {HTMLAudioElement} audio      - single audio element reused
 * @property {string|null}   currentBlobUrl - objectURL of playing chapter
 */
```

### 2.4 Title derivation input

```js
/**
 * @typedef {Object} TitleResult
 * @property {string}  title
 * @property {'derived'|'fallback'} source
 */
```

---

## 3. Module Interfaces

### 3.1 `apps/grandmas-tapes/recorder.js`

```js
/**
 * Start a recording session via kit/hear and MediaRecorder.
 * Resolves when recording is active.
 * Rejects with {code: 'mic-denied'|'no-mic', message} on failure.
 * @returns {Promise<void>}
 */
export async function start() {}

/**
 * Stop the current session and return the collected audio.
 * @returns {Promise<Blob>}
 */
export async function stop() {}

/** @returns {boolean} */
export function isRecording() {}
```

### 3.2 `apps/grandmas-tapes/store.js`

```js
/**
 * Open the IndexedDB database (name: 'grandmas-tapes', version: 1).
 * Creates the 'chapters' object store keyed by 'id' with an index on 'index'.
 * @returns {Promise<IDBDatabase>}
 */
export async function open() {}

/**
 * Persist a chapter. The record shape is fixed by the Chapter typedef.
 * @param {Chapter} chapter
 * @returns {Promise<void>}
 */
export async function putChapter(chapter) {}

/**
 * Update a chapter's title in place.
 * @param {string} id
 * @param {string} title  - non-empty, max 120 chars (caller must validate)
 * @returns {Promise<void>}
 */
export async function updateTitle(id, title) {}

/**
 * Delete a chapter by id.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteChapter(id) {}

/**
 * All chapters ordered by index ascending.
 * @returns {Promise<Chapter[]>}
 */
export async function getAllChapters() {}

/**
 * Highest existing index + 1. Returns 1 when empty.
 * @returns {Promise<number>}
 */
export async function nextIndex() {}
```

### 3.3 `apps/grandmas-tapes/transcript.js`

```js
/**
 * Derive a chapter title from a transcript.
 * Pure, synchronous.
 * First sentence: text up to and including the first '.', '!' or '?',
 * trimmed, truncated to 80 chars. Falls back to first 80 chars of the
 * trimmed transcript. Never returns an empty string for non-empty input.
 * @param {string} transcript
 * @returns {string}
 */
export function deriveTitle(transcript) {}

/**
 * Validate a user-edited title.
 * Returns the cleaned title, or null when invalid (empty/whitespace-only).
 * @param {string} raw
 * @returns {string|null}
 */
export function validateTitle(raw) {}

/**
 * Run the transcription flow for a saved chapter's audio.
 * Emits progress via the returned callbacks. Updates the chapter title
 * and transcript in the store, then returns the updated record.
 * @param {Chapter} chapter
 * @param {Callbacks} cb
 * @returns {Promise<Chapter>}
 *
 * @typedef {Object} Callbacks
 * @property {() => void} onStart
 * @property {(chapter: Chapter) => void} onComplete
 * @property {(reason: unknown) => void} onFail   - title becomes 'Chapter N'
 */
export async function transcribe(chapter, cb) {}
```

### 3.4 `apps/grandmas-tapes/player.js`

```js
/**
 * Initialise playback with the current chapter list.
 * Must be re-invoked (or refreshed) after any chapter add/delete.
 * @param {Chapter[]} chapters
 */
export function init(chapters) {}

/**
 * Play the chapter at the given array position from the beginning.
 * Announces the chapter title via kit/speak speak().
 * @param {number} position  - 0-based position in the current list
 */
export function playPosition(position) {}

/** Pause current playback without changing position. */
export function pause() {}

/** Resume or start playing the current chapter. */
export function resume() {}

/**
 * Advance to the next chapter (stops current audio first).
 * No-op when at the last chapter.
 */
export function next() {}

/**
 * Return to the previous chapter.
 * No-op when at the first chapter.
 */
export function previous() {}

/** Refresh the internal chapter list after a structural change. */
export function refresh(chapters) {}

/** Stop playback, release the objectURL, reset currentIndex to -1. */
export function stop() {}

/**
 * @returns {number} - 0-based position, or -1 when stopped
 */
export function currentPosition() {}
```

### 3.5 `apps/grandmas-tapes/chapter-list.js`

```js
/**
 * Render the ordered chapter list into the DOM.
 * Creates per-chapter: title input, duration label, delete button.
 * @param {Chapter[]} chapters
 * @param {ListHandlers} handlers
 *
 * @typedef {Object} ListHandlers
 * @property {(id: string) => void}             onDeleteRequest
 * @property {(id: string, title: string) => void} onTitleCommit
 * @property {(position: number) => void}       onSelectForPlayback
 */
export function renderChapters(chapters, handlers) {}

/**
 * Mark a chapter entry as busy (transcribing).
 * @param {string} id
 * @param {boolean} busy
 */
export function setChapterBusy(id, busy) {}
```

### 3.6 `apps/grandmas-tapes/ui.js`

```js
/**
 * Show a confirm dialog and resolve the user's choice.
 * Accessible: focus trapped in dialog, Escape cancels.
 * @param {string} message
 * @returns {Promise<boolean>}
 */
export function confirmDialog(message) {}

/**
 * Announce a message via the page's aria-live region.
 * @param {string} message
 */
export function announce(message) {}
```

---

## 4. HTML Structure (skeleton)

```html
<body>
  <header>
    <h1>Grandma's Tapes</h1>
    <p id="app-status" aria-live="polite"></p>
  </header>

  <main>
    <!-- Recording controls -->
    <button id="record-btn">Record</button>
    <button id="stop-btn" disabled>Stop</button>
    <span id="elapsed" aria-live="off">0:00</span>
    <span id="rec-indicator" hidden>●</span>

    <!-- Playback controls -->
    <audio id="audio" controls></audio>
    <div id="playback-controls">
      <button id="prev-btn">Previous chapter</button>
      <button id="play-btn">Play/Pause</button>
      <button id="next-btn">Next chapter</button>
    </div>

    <!-- Transcript panel -->
    <section id="transcript-panel" aria-label="Transcript">
      <div id="transcript-text"></div>
    </section>

    <!-- Chapter list -->
    <ul id="chapter-list" aria-label="Chapters"></ul>
  </main>
</body>
```

The playback region (audio + controls) has a `tabindex="0"` container so
arrow-key navigation for next/previous can be scoped to it.

---

## 5. Event Wiring

```
user clicks Record
  └─► recorder.start()   → Record disabled, Stop enabled, timer starts
user clicks Stop
  └─► recorder.stop()    → audio blob obtained
        ├─ index = store.nextIndex()
        ├─ store.putChapter({id, index, title: 'Transcribing…', audioBlob, transcript: '', createdAt})
        ├─ chapter-list.renderChapters(...); setChapterBusy(id, true)
        └─ transcript.transcribe(chapter, {onComplete, onFail})
              ├─ onComplete → title = deriveTitle(transcript)
              │              store.updateTitle; render; announce "Chapter N ready"
              └─ onFail    → title = `Chapter ${index}`
                             store.updateTitle; render; announce "Transcription failed"
user edits title, presses Enter or blurs
  └─► validateTitle(raw)
        ├─ valid   → store.updateTitle(id, cleaned); announce "Title saved"
        └─ invalid → restore previous title; announce "Title cannot be empty"
user clicks Delete
  └─► ui.confirmDialog("Delete this chapter?")
        ├─ true  → store.deleteChapter(id); player.refresh(remaining); announce "Chapter deleted"
        └─ false → no-op
user clicks Next / presses → in playback region
  └─► player.next() → playPosition(newPos)
        └─ kit/speak speak(chapter.title)   [exactly once per start]
audio 'ended' event
  └─► if not last chapter: player.next() else stop
```

---

## 6. Error Handling

| Failure | Behaviour |
|---|---|
| Microphone denied | `recorder.start()` rejects; announce "Microphone access was denied. Please allow microphone access and reload."; Record re-enabled |
| No microphone device | Distinct message: "No microphone was found on this device."; Record re-enabled |
| Transcription model error | `transcribe` calls `onFail`; chapter keeps audio; title becomes "Chapter N"; announced |
| IndexedDB unavailable (private mode) | Announce "Storage is unavailable. Recording will not be saved."; recording UI disabled |
| Audio playback fails (corrupt blob) | Announce "This chapter's audio could not be played."; advance to next chapter |

---

## 7. Loading Order

```
1. kit/net install()                          (synchronous, before any fetch)
2. detect()                                   (localVoicesAvailable for kit/speak)
3. store.open()                               (IndexedDB, blocking: app needs it)
   └─ on failure: storage-unavailable state, recording disabled
4. kit/hear init()                            (Moonshine / Whisper)
5. kit/speak init()
6. store.getAllChapters() → chapter-list.renderChapters, player.init
7. Ready
```

`kit/hear` init starts the model download in the background; recording is
possible before it completes, transcription of the first chapter waits for
init to resolve (queue pending transcriptions).

---

## 8. Correctness Properties

Mirrors requirements.md §Correctness Properties; maps to implementation
touchpoints.

| # | Property | Implementation guarantee |
|---|---|---|
| P-GT-1 | Chapter order stable after deletes | `index` never reassigned; list sorted by `index` |
| P-GT-2 | Title never empty | `validateTitle` rejects empty; UI restores previous title |
| P-GT-3 | Derived title ≤ 80 chars | `deriveTitle` truncates at 80 |
| P-GT-4 | Derived title non-empty for non-empty input | `deriveTitle` trims then falls back to 80-char slice of trimmed input |
| P-GT-5 | Deleting index K does not change surviving indices | `deleteChapter` removes one record; no renumber code path exists |
| P-GT-6 | `speak()` called once per playback start | `playPosition` calls `speak(chapter.title)` once; `next`/`previous` stop audio before starting the new chapter |

---

## 9. Privacy Invariants

- Audio blobs live only in IndexedDB (object store `chapters`) and in-memory
  object URLs; no remote upload, no export path (out of scope).
- Transcripts are stored alongside audio in the same record; never sent
  anywhere (net counter proves it).
- No `localStorage`; `sessionStorage` is not used by this app.
- Demo chapters (fictional) are bundled as static assets in
  `apps/grandmas-tapes/demo/` with clearly fictional names and content.
- `kit/net` is installed before any `fetch`; transcription after model cache
  is warm shows request count 0.
