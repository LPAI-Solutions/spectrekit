/**
 * apps/find-by-voice/ui.js — DOM helpers (task 4).
 *
 * All DOM mutations go through applyUpdate(); main.js never touches the
 * DOM directly. The bindings register handlers on the static elements of
 * index.html. The safety text element is never touched here.
 *
 * DOM and sessionStorage are injected for the Node tests via
 * _setDocument() / _setSessionStorage(); in the browser they resolve to
 * the real globals.
 *
 * → REQ-FV-3, REQ-FV-8, REQ-FV-10, REQ-FV-34, AC-FV-1, AC-FV-8, AC-FV-9
 */

// ─── Injectable environment ───────────────────────────────────────────────────

let _docInjected = null;
let _storeInjected = null;

/** Test hook: swap the document implementation. */
export function _setDocument(doc) {
  _docInjected = doc;
}

/** Test hook: swap the sessionStorage implementation. */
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

function el(id) {
  const d = doc();
  if (!d || typeof d.getElementById !== 'function') return null;
  return d.getElementById(id);
}

// ─── Speak toggle persistence (sessionStorage only, one boolean) ─────────────

const SPEAK_KEY = 'speakEnabled';

/**
 * Persisted Speak results state. True (on) when nothing is stored.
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
 * Persist the Speak results state.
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

// ─── applyUpdate ──────────────────────────────────────────────────────────────

/** Phases in which a cycle is running: Find disabled and aria-busy. */
const BUSY_PHASES = new Set(['loading', 'listening', 'searching']);

/**
 * Phases in which Find is disabled. 'confirming' waits for the user's
 * yes/no, so it is disabled but not busy. 'error' re-enables Find so the
 * user can retry without reloading (F3).
 */
const DISABLED_PHASES = new Set([
  'loading', 'listening', 'confirming', 'searching',
]);

/**
 * Apply a UIUpdate to the DOM.
 *
 * Phases:
 *   'loading'    — boot in progress; Find disabled, aria-busy.
 *   'ready'      — Find enabled, not busy, focused.
 *   'listening'  — microphone open; Find disabled, aria-busy.
 *   'confirming' — waiting for yes/no; Find disabled, not busy.
 *   'searching'  — search loop running; Find disabled, aria-busy.
 *   'error'      — Find enabled, not busy, focused (retry possible).
 *
 * Disabled and aria-busy are set together, so the button is never enabled
 * while aria-busy="true". When a cycle ends ('ready' or 'error') the
 * button gets the focus back (F9).
 *
 * @param {{
 *   result?: string,
 *   error?: string,
 *   phase?: 'loading'|'ready'|'listening'|'confirming'|'searching'|'error',
 *   mode?: 'basic'|'detail',
 * }} update
 */
export function applyUpdate(update = {}) {
  const find = el('find-btn');

  if (update.phase) {
    const disabled = DISABLED_PHASES.has(update.phase);
    const busy = BUSY_PHASES.has(update.phase);
    if (find) {
      if (disabled) find.setAttribute('disabled', '');
      else find.removeAttribute('disabled');
      find.setAttribute('aria-busy', busy ? 'true' : 'false');
      if (!disabled && typeof find.focus === 'function') find.focus();
    }
    // The object list stays a Tab stop; while a cycle runs a screen reader
    // announces it as unavailable and choosing an entry does nothing.
    const list = el('object-list');
    if (list) list.setAttribute('aria-disabled', disabled ? 'true' : 'false');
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
        : 'Basic mode: finds 80 common objects and says their side.';
    }
  }
}

// ─── Bindings ────────────────────────────────────────────────────────────────

/**
 * Register the Find button's handlers. Enter and Space fire on keydown
 * (preventDefault stops the synthetic click); a click that follows a key
 * press is absorbed, so one key press starts exactly one cycle.
 * @param {() => void} onFind
 */
export function bindFindButton(onFind) {
  const btn = el('find-btn');
  if (!btn || typeof onFind !== 'function') return;

  let keyboardActivated = false;

  btn.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    ev.preventDefault?.();
    keyboardActivated = true;
    onFind();
  });

  btn.addEventListener('click', () => {
    if (keyboardActivated) {
      keyboardActivated = false;
      return;
    }
    onFind();
  });
}

/**
 * Register the Speak results toggle's change handler; persists the value.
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
 * Sync the Speak results checkbox with a persisted value.
 * @param {boolean} enabled
 */
export function setSpeakToggleChecked(enabled) {
  const toggle = el('speak-toggle');
  if (toggle) toggle.checked = Boolean(enabled);
}


// ─── Object list (task 11): a way to choose without speaking or typing ──────

const OPTION_ID_PREFIX = 'object-option-';

/**
 * Fill the listbox #object-list with one option per entry, in the given
 * order. The first option is the active one. Does nothing when the page has
 * no list or the document cannot create elements.
 * @param {{cls: string, name: string}[]} entries
 * @returns {number} the number of options made
 */
export function populateObjectList(entries) {
  const list = el('object-list');
  const d = doc();
  if (!list || typeof d?.createElement !== 'function' || !Array.isArray(entries)) return 0;

  while (list.firstChild) list.removeChild(list.firstChild);
  entries.forEach(({ cls, name }, i) => {
    const li = d.createElement('li');
    li.id = `${OPTION_ID_PREFIX}${i}`;
    li.setAttribute('role', 'option');
    li.setAttribute('data-class', cls);
    li.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
    li.textContent = name;
    list.appendChild(li);
  });
  if (entries.length > 0) list.setAttribute('aria-activedescendant', `${OPTION_ID_PREFIX}0`);
  return entries.length;
}

/**
 * Make #object-list operable without typing: Arrow Up/Down, Home and End
 * move the active option, Enter or Space chooses it, a click (which is what
 * a screen reader's activate gesture sends) chooses the option clicked.
 * The list is one Tab stop; the active option is named by
 * aria-activedescendant.
 * @param {(cls: string) => void} onChoose
 */
export function bindObjectList(onChoose) {
  const list = el('object-list');
  if (!list || typeof onChoose !== 'function') return;

  const options = () => Array.from(list.children ?? []);
  let active = 0;

  const setActive = (index) => {
    const opts = options();
    if (opts.length === 0) return null;
    const next = Math.max(0, Math.min(opts.length - 1, index));
    opts[active]?.setAttribute('aria-selected', 'false');
    active = next;
    const opt = opts[next];
    opt.setAttribute('aria-selected', 'true');
    list.setAttribute('aria-activedescendant', opt.id);
    opt.scrollIntoView?.({ block: 'nearest' });
    return opt;
  };

  list.addEventListener('keydown', (ev) => {
    switch (ev.key) {
      case 'ArrowDown': ev.preventDefault?.(); setActive(active + 1); break;
      case 'ArrowUp': ev.preventDefault?.(); setActive(active - 1); break;
      case 'Home': ev.preventDefault?.(); setActive(0); break;
      case 'End': ev.preventDefault?.(); setActive(options().length - 1); break;
      case 'Enter':
      case ' ': {
        ev.preventDefault?.();
        const cls = options()[active]?.getAttribute('data-class');
        if (cls) onChoose(cls);
        break;
      }
      default:
    }
  });

  list.addEventListener('click', (ev) => {
    const target = ev.target;
    const cls = target?.getAttribute?.('data-class');
    if (!cls) return;
    const index = options().indexOf(target);
    if (index >= 0) setActive(index);
    onChoose(cls);
  });
}

// ─── Guiding sound toggle (task 8; in memory, not persisted) ────────────────

/**
 * Current state of the Guiding sound checkbox. True (on) when the element
 * is absent.
 * @returns {boolean}
 */
export function readGuidanceToggleState() {
  const toggle = el('guidance-toggle');
  return toggle ? Boolean(toggle.checked) : true;
}

/**
 * Register the Guiding sound toggle's change handler.
 * @param {(enabled: boolean) => void} onChange
 */
export function bindGuidanceToggle(onChange) {
  const toggle = el('guidance-toggle');
  if (!toggle || typeof onChange !== 'function') return;
  toggle.addEventListener('change', () => onChange(Boolean(toggle.checked)));
}
