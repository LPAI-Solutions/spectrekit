/**
 * apps/haunted-mirror/ui.js — DOM helpers (task 2).
 *
 * All DOM mutations for the app go through applyUpdate(); main.js never
 * touches the DOM directly. The bindings register handlers on the static
 * elements of index.html.
 *
 * DOM and sessionStorage are injected for the Node tests via
 * _setDocument() / _setSessionStorage(); in the browser they resolve to
 * the real globals.
 *
 * → REQ-HM-3, REQ-HM-12, REQ-HM-13, REQ-HM-16, AC-HM-10, AC-HM-16
 */

// ─── Injectable environment ───────────────────────────────────────────────────

let _docInjected = null;  // the injected document (null = use global)

/**
 * Test hook: swap the document implementation.
 * @param {object|null} doc
 */
export function _setDocument(doc) {
  _docInjected = doc;
}

/**
 * Test hook: swap the sessionStorage implementation.
 * @param {object|null} store
 */
let _storeInjected = null;
export function _setSessionStorage(store) {
  _storeInjected = store;
}

/** Test hook: restore defaults. */
export function _reset() {
  _docInjected = null;
  _storeInjected = null;
}

function doc() {
  return _docInjected ?? globalThis.document;
}

function store() {
  // Reading sessionStorage can throw (blocked storage); treat as absent.
  try {
    return _storeInjected ?? globalThis.sessionStorage;
  } catch {
    return null;
  }
}

/** getElementById, or null when the element is not in the document. */
function el(id) {
  const d = doc();
  if (!d || typeof d.getElementById !== 'function') return null;
  return d.getElementById(id);
}

// ─── Speak toggle persistence (sessionStorage only, REQ-HM-16) ───────────────

const SPEAK_KEY = 'speakEnabled';

/**
 * Read the persisted Speak Results toggle state.
 * Returns true (on) when no value is stored — the default.
 * @returns {boolean}
 */
export function readSpeakToggleState() {
  const s = store();
  if (!s || typeof s.getItem !== 'function') return true;
  let raw;
  try {
    raw = s.getItem(SPEAK_KEY);
  } catch {
    return true;
  }
  if (raw === null || raw === undefined) return true;
  return raw !== 'false';
}

/**
 * Persist the Speak Results toggle state to sessionStorage.
 * @param {boolean} enabled
 */
export function writeSpeakToggleState(enabled) {
  const s = store();
  if (!s || typeof s.setItem !== 'function') return;
  try {
    s.setItem(SPEAK_KEY, enabled ? 'true' : 'false');
  } catch {
    // storage blocked: the toggle still works for this page view
  }
}

// ─── UIUpdate ────────────────────────────────────────────────────────────────

/**
 * Apply a UIUpdate to the DOM.
 *
 * Phases:
 *   'loading'    — boot in progress; Describe disabled, aria-busy (AC-HM-10).
 *   'ready'      — Describe enabled, aria-busy cleared (AC-HM-10 inverse).
 *   'describing' — inference in progress; Describe disabled, aria-busy=true.
 *   'error'      — fatal app error (camera/model); Describe stays disabled
 *                  until reload (REQ-HM-27, AC-HM-32), aria-busy cleared.
 *
 * The disabled flag and aria-busy are always set together, so the button is
 * never enabled while aria-busy="true" (P-HM-3).
 *
 * @param {{
 *   result?: string,
 *   error?: string,
 *   phase?: 'loading'|'ready'|'describing'|'error',
 *   mode?: 'basic'|'detail',
 *   detailProgress?: number,
 *   detailPhase?: string,
 * }} update
 */
export function applyUpdate(update = {}) {
  const describe = el('describe-btn');

  if (update.phase) {
    const busy = update.phase === 'loading' || update.phase === 'describing';
    const disabled =
      update.phase === 'loading'
      || update.phase === 'describing'
      || update.phase === 'error';
    if (describe) {
      if (disabled) describe.setAttribute('disabled', '');
      else describe.removeAttribute('disabled');
      describe.setAttribute('aria-busy', busy ? 'true' : 'false');
    }
  }

  const region = el('result-region');
  if (region) {
    if (update.error !== undefined) region.textContent = update.error;
    else if (update.result !== undefined) region.textContent = update.result;
  }

  if (update.mode) {
    const badge = el('mode-badge');
    if (badge) {
      badge.textContent = update.mode === 'detail'
        ? 'Detail mode (WebGPU)'
        : 'Basic mode: names 80 common objects and their side.';
    }
  }

  if (update.detailProgress !== undefined || update.detailPhase !== undefined) {
    const progress = el('detail-progress');
    if (progress) {
      progress.removeAttribute('hidden');
      const pct = Math.round(update.detailProgress ?? 0);
      progress.textContent =
        `Detail model: ${update.detailPhase ?? 'loading'} ${pct}%`;
    }
  }
}

// ─── Bindings ────────────────────────────────────────────────────────────────

/**
 * Register the Describe button's click/keydown handlers.
 *
 * Enter and Space activate the button via keydown (preventDefault stops the
 * browser's synthetic click, so exactly one describe cycle per key press).
 * A pointer click is handled by the click listener; the _keyboardActivated
 * guard absorbs any synthetic click that a keyboard press still emits.
 *
 * @param {() => void} onDescribe
 */
export function bindDescribeButton(onDescribe) {
  const btn = el('describe-btn');
  if (!btn || typeof onDescribe !== 'function') return;

  let keyboardActivated = false;
  let forget = null;

  btn.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    ev.preventDefault?.();
    // Absorb a click of this key press, but not a later one: the button is
    // disabled during the cycle, so it may never get the keyup.
    keyboardActivated = true;
    clearTimeout(forget);
    forget = setTimeout(() => { keyboardActivated = false; }, 500);
    if (ev.repeat) return; // the key is held down
    onDescribe();
  });

  btn.addEventListener('click', () => {
    if (keyboardActivated) {
      keyboardActivated = false;
      return;
    }
    onDescribe();
  });
}

/**
 * Register the Speak Results toggle's change handler.
 * Persists the new value to sessionStorage (REQ-HM-16) and calls onChange.
 * @param {(enabled: boolean) => void} onChange
 */
export function bindSpeakToggle(onChange) {
  const toggle = el('speak-toggle');
  if (!toggle || typeof onChange !== 'function') return;

  toggle.addEventListener('change', () => {
    const enabled = Boolean(toggle.checked);
    writeSpeakToggleState(enabled);
    onChange(enabled);
  });
}

/**
 * Register the Detail button's click handler.
 * No-op when the button is not in the DOM (gpuReady false, REQ-HM-23).
 * @param {() => void} onDetailRequest
 */
export function bindDetailButton(onDetailRequest) {
  const btn = el('detail-btn');
  if (!btn || typeof onDetailRequest !== 'function') return;
  btn.addEventListener('click', () => onDetailRequest());
}

// ─── Small state helpers used by main.js ─────────────────────────────────────

/**
 * Sync the Speak results checkbox with a persisted value (main.js reads
 * sessionStorage before the first user interaction and mirrors it here).
 * @param {boolean} enabled
 */
export function setSpeakToggleChecked(enabled) {
  const toggle = el('speak-toggle');
  if (toggle) toggle.checked = Boolean(enabled);
}

/**
 * Detail button lifecycle, step 1 (REQ-HM-20, REQ-HM-23): when WebGPU is
 * ready the button (hidden in index.html) is revealed; otherwise it is
 * removed from the DOM. Call before bindDetailButton.
 * @param {boolean} gpuReady
 */
export function setDetailAvailable(gpuReady) {
  const btn = el('detail-btn');
  if (!btn) return;
  if (gpuReady) btn.removeAttribute('hidden');
  else removeElement(btn);
}

/**
 * Detail button lifecycle, step 2 (REQ-HM-22, AC-HM-24): remove the
 * button from the DOM after the detail model has loaded.
 */
export function hideDetailButton() {
  const btn = el('detail-btn');
  if (btn) removeElement(btn);
}

function removeElement(node) {
  if (typeof node.remove === 'function') node.remove();
  else node.parentNode?.removeChild?.(node);
}
