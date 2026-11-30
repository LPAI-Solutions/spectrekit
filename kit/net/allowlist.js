/**
 * kit/net/allowlist.js
 *
 * Static list of origins that are permitted to receive outgoing requests.
 * The app's own origin (location.origin) is handled at runtime in index.js
 * and does not need to appear here.
 *
 * REQ-27 / design §3.8
 */

/** @type {string[]} Permitted origins for outgoing requests. */
export const ALLOWED_ORIGINS = [
  'https://huggingface.co',
  'https://cdn-lfs.huggingface.co',
];
