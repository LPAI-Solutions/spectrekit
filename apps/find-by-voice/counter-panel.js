/**
 * apps/find-by-voice/counter-panel.js — network counter display (task 4).
 *
 * Polls kit/net getTotals() every second and renders the snapshot into
 * #counter-label and #counter-origins. Zero requests → exactly
 * "Since load: 0 requests". The panel only reads kit/net; it never
 * fetches and never caches the snapshot.
 *
 * → REQ-FV-11, REQ-FV-12, AC-FV-30, AC-FV-31
 */

import { getTotals as kitGetTotals } from '../../kit/net/index.js';

const POLL_MS = 1000;

let _getTotals = kitGetTotals;
let _document =
  typeof globalThis.document !== 'undefined' ? globalThis.document : null;
let _setIntervalFn = (fn, ms) => globalThis.setInterval(fn, ms);
let _clearIntervalFn = (id) => globalThis.clearInterval(id);
let _intervalId = null;
let _running = false;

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
    while (origins.firstChild !== undefined && origins.firstChild !== null) {
      origins.removeChild(origins.firstChild);
    }
    if (requestCount > 0 && typeof doc.createElement === 'function') {
      for (const origin of Object.keys(byOrigin)) {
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

/** Start polling; renders immediately. Idempotent. */
export function start() {
  if (_running) return;
  _running = true;
  render();
  _intervalId = _setIntervalFn(render, POLL_MS);
}

/** Stop polling. */
export function stop() {
  if (!_running) return;
  _running = false;
  if (_intervalId !== null && _intervalId !== undefined) {
    _clearIntervalFn(_intervalId);
  }
  _intervalId = null;
}

/** @internal */
export function _isRunning() {
  return _running;
}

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

/** Force one render. @internal */
export function _render() {
  render();
}
