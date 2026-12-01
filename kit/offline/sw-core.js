/**
 * kit/offline/sw-core.js
 *
 * Pure, node-testable functions for the SpectreKit service worker.
 *
 * The three routing/naming functions (cacheName, routeFor, staleCaches)
 * are fully pure. The three event handlers (handleInstall, handleActivate,
 * handleFetch) take every dependency (caches, fetch, manifest data) as an
 * argument, so sw.js is a thin wiring layer and the behaviour can be tested
 * in node with a fake caches/fetch object (AC-37, AC-35, AC-38).
 *
 * The worker must NOT cache model files: transformers.js already stores
 * them in the Cache API when env.useBrowserCache is true (kit/net/model-env.js),
 * and the team's offline measurement (Tor 1) saw 0 requests with that cache
 * warm. This layer caches only the app shell and self-hosted WASM/vendor
 * files listed by the app in its shell manifest.
 *
 * REQ-29, REQ-30, REQ-31
 */

/**
 * Header put on every response that the worker answers from the shell cache.
 * kit/net/index.js reads it (same string, kept in step by a test) and does
 * not count such a response as a network request (REQ-39).
 */
export const FROM_CACHE_HEADER = 'x-spectrekit-from-cache';

/**
 * Copy of a cached response with the FROM_CACHE_HEADER mark. Status, status
 * text, other headers and the body stream are unchanged. The original is not
 * modified (a Response's headers are immutable when it comes from the Cache).
 *
 * @param {Response} cached
 * @returns {Response}
 */
export function markFromCache(cached) {
  const headers = new Headers(cached.headers);
  headers.set(FROM_CACHE_HEADER, '1');
  return new Response(cached.body, {
    status: cached.status,
    statusText: cached.statusText,
    headers,
  });
}

/**
 * Return the versioned CacheStorage name for the app shell.
 *
 * @param {string} version  - e.g. '1', '2', a git short-SHA, etc.
 * @returns {string}        - e.g. 'spectrekit-shell-v1'
 */
export function cacheName(version) {
  return `spectrekit-shell-v${version}`;
}

/**
 * Decide how a fetch request should be handled.
 *
 * Rules:
 *  - Any URL that is in the shell list → 'shell-cache-first'
 *  - Any URL whose origin differs from the app's own origin → 'passthrough'
 *    (cross-origin requests are never intercepted; model files managed by
 *    transformers.js are left alone this way)
 *  - Same-origin URLs not in the shell list → 'passthrough'
 *
 * @param {string}   url
 * @param {{ shellUrls: string[], origin: string }} options
 *   shellUrls – absolute URLs of files to serve cache-first
 *   origin    – the app's own origin
 * @returns {'shell-cache-first' | 'passthrough'}
 */
export function routeFor(url, { shellUrls, origin }) {
  if (shellUrls.includes(url)) return 'shell-cache-first';

  let requestOrigin;
  try {
    requestOrigin = new URL(url).origin;
  } catch {
    // Malformed URL — do not intercept.
    return 'passthrough';
  }

  if (requestOrigin !== origin) return 'passthrough';

  return 'passthrough';
}

/**
 * Return the subset of cache names that are stale (i.e. not the current one).
 *
 * Only names starting with the shell-cache prefix are considered, so caches
 * owned by transformers.js (model files) are never deleted.
 *
 * @param {string[]} allNames    - result of caches.keys() in the browser
 * @param {string}   currentName - the cache name for the active version
 * @returns {string[]}           - names to delete; never includes currentName
 */
export function staleCaches(allNames, currentName) {
  return allNames.filter(
    (name) =>
      name.startsWith('spectrekit-shell-v') && name !== currentName,
  );
}

/**
 * Install handler: precache the shell files into the versioned cache.
 *
 * @param {{ caches: Object, name: string, shellUrls: string[], fetchImpl: Function }} deps
 *   caches     - the CacheStorage object (browser: self.caches; tests: a fake)
 *   name       - cacheName(version) for this release
 *   shellUrls  - absolute URLs to precache
 *   fetchImpl  - fetch to download shell files (in the real SW: self.fetch)
 * @returns {Promise<string>} the cache name that was populated
 */
export async function handleInstall({ caches, name, shellUrls, fetchImpl }) {
  const cache = await caches.open(name);
  for (const url of shellUrls) {
    const response = await fetchImpl(url);
    if (!response || !response.ok) {
      throw new Error(`[kit/offline] shell file failed to precache: ${url}`);
    }
    await cache.put(url, response);
  }
  return name;
}

/**
 * Activate handler: delete stale versioned shell caches.
 *
 * @param {{ caches: Object, currentName: string }} deps
 * @returns {Promise<string[]>} the names that were deleted
 */
export async function handleActivate({ caches, currentName }) {
  const allNames = await caches.keys();
  const stale = staleCaches(allNames, currentName);
  for (const name of stale) {
    await caches.delete(name);
  }
  return stale;
}

/**
 * Fetch handler: cache-first for shell URLs, null (passthrough) otherwise.
 *
 * Returns the Response to use, or null when the request must not be
 * intercepted (the worker then lets the network path handle it).
 *
 * @param {{ caches: Object, request: (Request|{url:string}), fetchImpl: Function,
 *           name: string, shellUrls: string[], origin: string }} deps
 * @returns {Promise<Response|null>}
 */
export async function handleFetch({
  caches,
  request,
  fetchImpl,
  name,
  shellUrls,
  origin,
}) {
  const url = request && typeof request.url === 'string' ? request.url : String(request);

  if (routeFor(url, { shellUrls, origin }) !== 'shell-cache-first') {
    return null;
  }

  const cache = await caches.open(name);
  const cached = await cache.match(url);
  if (cached) return markFromCache(cached);

  const response = await fetchImpl(request);
  if (response && response.ok) {
    await cache.put(url, response);
  }
  return response;
}
