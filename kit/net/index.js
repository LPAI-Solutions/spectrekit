/**
 * kit/net/index.js
 *
 * Fetch wrapper and network counter.
 *
 * Call install() once at app start (before any other fetch call).
 * It is idempotent: subsequent calls are no-ops.
 *
 * REQ-25, REQ-26, REQ-27 / design §3.7, §2.5, §2.6
 */

import { ALLOWED_ORIGINS } from './allowlist.js';

/**
 * @typedef {Object} NetRecord
 * @property {string}  url
 * @property {string}  origin
 * @property {number}  bytes
 * @property {number}  timestamp  - Date.now()
 * @property {boolean} allowed    - true when origin is on the allow-list
 */

/**
 * @typedef {Object} NetTotals
 * @property {number}                requestCount
 * @property {number}                totalBytes
 * @property {Record<string,number>} byOrigin
 * @property {number}                violations  - requests to non-allowed origins
 */

/** @type {NetRecord[]} */
const _records = [];

/** Whether install() has already patched globalThis.fetch. */
let _installed = false;

/**
 * Determine whether a given origin is permitted.
 *
 * An origin is allowed when it appears in ALLOWED_ORIGINS, in the caller-
 * supplied extraAllowedOrigins list, or matches the page's own origin
 * (location.origin when defined in the current environment).
 *
 * @param {string}   origin
 * @param {string[]} extraAllowedOrigins
 * @returns {boolean}
 */
function _isAllowed(origin, extraAllowedOrigins) {
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (extraAllowedOrigins.includes(origin)) return true;
  // Page's own origin — only meaningful in browser environments.
  if (
    typeof globalThis.location !== 'undefined' &&
    globalThis.location.origin &&
    globalThis.location.origin !== 'null' &&
    origin === globalThis.location.origin
  ) {
    return true;
  }
  return false;
}

/**
 * Header that the service worker (kit/offline/sw-core.js, FROM_CACHE_HEADER)
 * sets on responses it serves from the shell cache.
 */
export const FROM_CACHE_HEADER = 'x-spectrekit-from-cache';

/**
 * True when the response carries the offline-cache mark.
 * @param {Response} response
 * @returns {boolean}
 */
function _isFromCache(response) {
  try {
    return response?.headers?.get(FROM_CACHE_HEADER) === '1';
  } catch {
    return false;
  }
}

/**
 * Measure the byte size of a Response body without consuming it.
 *
 * Strategy:
 *   1. Prefer the Content-Length header (fast path, no body clone needed).
 *   2. If absent or zero, clone the response, read the body as an
 *      ArrayBuffer, and return its byte length.
 *
 * Returns 0 when the body is unavailable (e.g. opaque responses).
 *
 * @param {Response} response
 * @returns {Promise<number>}
 */
async function _measureBytes(response) {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null) {
    const n = Number(contentLength);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  // Clone so the original response body stream is not consumed.
  try {
    const clone = response.clone();
    const buffer = await clone.arrayBuffer();
    return buffer.byteLength;
  } catch {
    // Opaque or already-consumed response — treat as 0 bytes.
    return 0;
  }
}

/**
 * Install the fetch wrapper.
 * Idempotent: safe to call more than once; only the first call takes effect.
 *
 * @param {{ extraAllowedOrigins?: string[] }} [config]
 */
export function install(config = {}) {
  if (_installed) return;
  _installed = true;

  const extraAllowedOrigins = Array.isArray(config.extraAllowedOrigins)
    ? config.extraAllowedOrigins
    : [];

  const originalFetch = globalThis.fetch.bind(globalThis);

  /**
   * Replacement fetch that records every request then delegates to the
   * original implementation. The function returns the same Promise<Response>
   * that the original fetch would have returned, so callers are unaffected.
   *
   * Byte measurement is done asynchronously on a cloned response so the
   * original response body is never consumed by the counter.
   */
  globalThis.fetch = async function wrappedFetch(input, init) {
    const url =
      input instanceof Request
        ? input.url
        : typeof input === 'string'
        ? input
        : String(input);

    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      // Relative URLs — resolve against the page origin when available.
      origin =
        typeof globalThis.location !== 'undefined'
          ? globalThis.location.origin
          : 'unknown';
    }

    const allowed = _isAllowed(origin, extraAllowedOrigins);
    if (!allowed) {
      console.warn(`[kit/net] Request to non-allowed origin: ${origin} (${url})`);
    }

    const response = await originalFetch(input, init);

    // An answer from the offline cache (kit/offline marks it) is not a
    // network request: it is neither counted nor measured. The caller gets
    // the response unchanged.
    if (_isFromCache(response)) return response;

    // Measure bytes asynchronously; record once measurement completes.
    _measureBytes(response).then((bytes) => {
      /** @type {NetRecord} */
      const record = {
        url,
        origin,
        bytes,
        timestamp: Date.now(),
        allowed,
      };
      _records.push(record);
    });

    return response;
  };
}

/**
 * Return a snapshot of all recorded network activity.
 *
 * @returns {NetTotals}
 */
export function getTotals() {
  let totalBytes = 0;
  let violations = 0;
  /** @type {Record<string,number>} */
  const byOrigin = {};

  for (const record of _records) {
    totalBytes += record.bytes;
    byOrigin[record.origin] = (byOrigin[record.origin] ?? 0) + record.bytes;
    if (!record.allowed) violations += 1;
  }

  return {
    requestCount: _records.length,
    totalBytes,
    byOrigin,
    violations,
  };
}

/**
 * Reset all counters to zero.
 * Useful for tests and for verifying the offline state after model caching.
 */
export function reset() {
  _records.length = 0;
}
