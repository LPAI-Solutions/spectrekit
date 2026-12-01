/**
 * apps/haunted-mirror/counter-panel.js — network counter display (task 4).
 *
 * Polls kit/net getTotals() every second and renders the snapshot into
 * the #counter-panel aside:
 *   - requestCount === 0 → label is exactly "Since load: 0 requests"
 *   - requestCount > 0   → label shows the count and total bytes, and the
 *     #counter-origins <dl> lists bytes per origin.
 *
 * start() renders immediately (so a warm page shows the zero state without
 * waiting a second), then keeps polling. stop() clears the interval; used
 * by tests to prevent timer leaks.
 *
 * The panel reads kit/net only; it never fetches anything itself, and it
 * writes the snapshot straight from getTotals() to the DOM without caching,
 * so the displayed count always equals the counter (P-HM-5).
 *
 * → REQ-HM-24, REQ-HM-25, REQ-HM-26, AC-HM-25, AC-HM-26, AC-HM-27
 */

import { getTotals as kitGetTotals } from '../../kit/net/index.js';

const POLL_MS = 1000;

// ─── Injectables (tests override via the _set* hooks) ───────────────────────

let _getTotals = kitGetTotals;
let _document =
  typeof globalThis.document !== 'undefined' ? globalThis.document : null;
let _setIntervalFn = (fn, ms) => globalThis.setInterval(fn, ms);
let _clearIntervalFn = (id) => globalThis.clearInterval(id);
let _intervalId = null;
let _running = false;

// ─── Rendering ───────────────────────────────────────────────────────────────

/**
 * Read a fresh snapshot from kit/net and write it to the DOM.
 * @returns {void}
 */
function render() {
  const doc = _document;
  if (!doc || typeof doc.getElementById !== 'function') return;

  let totals;
  try {
    totals = _getTotals();
  } catch (err) {
    console.error('counter-panel: getTotals() failed —', err);
    return;
  }

  const { requestCount = 0, totalBytes = 0, byOrigin = {} } = totals ?? {};

  const label = doc.getElementById('counter-label');
  if (label) {
    label.textContent =
      requestCount === 0
        ? 'Since load: 0 requests'
        : `Since load: ${requestCount} requests, ${totalBytes} bytes`;
  }

  const origins = doc.getElementById('counter-origins');
  if (origins) {
    // Rebuild from the fresh snapshot; no caching between polls.
    while (typeof origins.firstChild !== 'undefined' && origins.firstChild !== null) {
      origins.removeChild(origins.firstChild);
    }
    if (requestCount > 0) {
      for (const origin of Object.keys(byOrigin)) {
        if (typeof doc.createElement !== 'function') break;
        const dt = doc.createElement('dt');
        dt.textContent = origin;
        const dd = doc.createElement('dd');
        dd.textContent = `${byOrigin[origin]} bytes`;
        origins.appendChild(dt);
        origins.appendChild(dd);
      }
    }
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Start polling kit/net and updating the counter panel every second.
 * Renders immediately, then on each tick. Idempotent.
 */
export function start() {
  if (_running) return;
  _running = true;
  render();
  _intervalId = _setIntervalFn(render, POLL_MS);
}

/**
 * Stop polling (used in tests to prevent timer leaks).
 */
export function stop() {
  if (!_running) return;
  _running = false;
  if (_intervalId !== null && _intervalId !== undefined) {
    _clearIntervalFn(_intervalId);
  }
  _intervalId = null;
}

/** Whether the poll loop is active. @internal */
export function _isRunning() {
  return _running;
}

// ─── Test hooks ──────────────────────────────────────────────────────────────

/** @internal */
export function _setDocument(doc) {
  _document = doc;
}

/** @internal */
export function _setGetTotals(fn) {
  _getTotals = fn;
}

/** @internal */
export function _setTimers(setIntervalFn, clearIntervalFn) {
  _setIntervalFn = setIntervalFn;
  _clearIntervalFn = clearIntervalFn;
}

/** Force one render without waiting for the interval tick. @internal */
export function _render() {
  render();
}
