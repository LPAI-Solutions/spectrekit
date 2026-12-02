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
 * REQ-29, REQ-30, REQ-31, REQ-39, REQ-41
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


// ─── Update check on navigation (REQ-41, finding F14) ───────────────────────

/** Time limit for the manifest request of the update check. */
export const MANIFEST_TIMEOUT_MS = 3000;

/** A manifest needs a version and a list of shell files. */
function isManifest(value) {
  return Boolean(value) && typeof value === 'object'
    && Boolean(value.version) && Array.isArray(value.shellUrls);
}

/**
 * Fetch shell-manifest.json from the network, never from a cache
 * (`cache: 'no-store'`), with a time limit. Resolves with the manifest, or
 * with null when the request fails, answers with an error status, returns
 * something that is not a manifest, or takes longer than the limit. Never
 * throws. The request is aborted when the limit is reached.
 *
 * @param {{ fetchImpl: Function, manifestUrl: string, timeoutMs?: number,
 *           setTimer?: Function, clearTimer?: Function }} deps
 *   setTimer(callback, ms) and clearTimer(id) are test hooks.
 * @returns {Promise<{version: string, shellUrls: string[]}|null>}
 */
export async function fetchNetworkManifest({
  fetchImpl,
  manifestUrl,
  timeoutMs = MANIFEST_TIMEOUT_MS,
  setTimer = (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
}) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timerId;
  const timedOut = new Promise((resolve) => {
    timerId = setTimer(() => {
      controller?.abort();
      resolve(null);
    }, timeoutMs);
  });

  const loaded = (async () => {
    try {
      const response = await fetchImpl(manifestUrl, {
        cache: 'no-store',
        signal: controller?.signal,
      });
      if (!response || !response.ok) return null;
      const manifest = await response.json();
      return isManifest(manifest) ? manifest : null;
    } catch {
      return null;
    }
  })();

  try {
    return await Promise.race([loaded, timedOut]);
  } finally {
    clearTimer(timerId);
  }
}

/**
 * Compare the network manifest with the version the worker serves. When the
 * version differs, precache the new shell into a cache named for the new
 * version. Nothing is deleted and no state is switched here: the caller does
 * that with the returned value (precache, switch, delete, in that order).
 *
 * Returns null, and leaves every existing cache as it was, when the manifest
 * cannot be had in time, has the same version, or the precache fails (a half
 * filled new cache is removed).
 *
 * The shell files are fetched with `cache: 'reload'`: a static host sends
 * max-age, and without it the "new" cache could be filled with old files.
 *
 * @param {{ caches: Object, fetchImpl: Function, manifestUrl: string,
 *           currentVersion: string, toShellUrls: (manifest: Object) => string[],
 *           timeoutMs?: number, setTimer?: Function, clearTimer?: Function }} deps
 *   toShellUrls - resolves the manifest's entries to absolute URLs
 * @returns {Promise<{version: string, name: string, shellUrls: string[]}|null>}
 */
export async function updateShellIfChanged({
  caches,
  fetchImpl,
  manifestUrl,
  currentVersion,
  toShellUrls,
  timeoutMs,
  setTimer,
  clearTimer,
}) {
  const manifest = await fetchNetworkManifest({
    fetchImpl, manifestUrl, timeoutMs, setTimer, clearTimer,
  });
  if (!manifest) return null;

  const version = String(manifest.version);
  if (version === String(currentVersion)) return null;

  const name = cacheName(version);
  const shellUrls = toShellUrls(manifest);
  try {
    await handleInstall({
      caches,
      name,
      shellUrls,
      fetchImpl: (url) => fetchImpl(url, { cache: 'reload' }),
    });
  } catch {
    try { await caches.delete(name); } catch { /* nothing more to undo */ }
    return null;
  }
  return { version, name, shellUrls };
}
