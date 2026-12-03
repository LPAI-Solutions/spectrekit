/**
 * kit/offline/sw.js
 *
 * SpectreKit service worker — app shell cache-first strategy.
 *
 * MANUAL CHECK LIST for AC-36 (cannot be automated in node:test):
 * ─────────────────────────────────────────────────────────────────
 * 1. Serve the app with a static web server (any http-server or
 *    'python3 -m http.server' from the repo root).
 * 2. Open the app in Chrome or Edge. Wait until the kit:progress
 *    messages stop (models downloaded and cached).
 * 3. Open DevTools → Application → Service Workers. Confirm the
 *    worker shows status "activated and is running".
 * 4. Open Application → Cache Storage and check that
 *    "spectrekit-shell-v<version>" contains the shell files (or the prefix
 *    named by "cachePrefix" in the app's manifest, for example
 *    "spectrekit-hm-shell-v<version>").
 * 5. Go to Network tab; tick "Offline".
 * 6. Reload the page (Ctrl+Shift+R).
 * 7. The app must load fully without any red network errors.
 * 8. Close DevTools. Tick "Offline" off again.
 * ─────────────────────────────────────────────────────────────────
 *
 * This file is a thin wiring layer. All routing and caching logic
 * lives in sw-core.js so it can be tested in node without a browser.
 *
 * A worker only controls pages under the folder it is served from, and a
 * plain static host cannot send Service-Worker-Allowed. So each app has its
 * own worker file in its own folder that imports this one:
 *
 *   // apps/<app>/sw.js
 *   import '../../kit/offline/sw.js';
 *
 * The app that registers the worker must provide a JSON manifest at the
 * same path as the worker (self.location, i.e. the app's sw.js), named
 * 'shell-manifest.json', with the shape:
 *
 *   {
 *     "version": "1",
 *     "cachePrefix": "spectrekit-hm-shell-v",   (optional, REQ-42)
 *     "shellUrls": ["./", "./index.html", "../../kit/boot.js", ...]
 *   }
 *
 * "cachePrefix" names the shell cache: the cache is <cachePrefix><version>.
 * It must be [a-z0-9-] and end with "-v", otherwise the default
 * "spectrekit-shell-v" is used. Every worker on one origin needs its own
 * prefix, and no prefix may be the start of another: a worker deletes every
 * cache that starts with its own prefix (and only those).
 *
 * Entries may be relative; they are resolved against the worker's location
 * here, because sw-core.js compares absolute URL strings. Absolute entries
 * pass through unchanged. The manifest itself is added to the shell, so a
 * worker that the browser stopped and restarted (no install event) can
 * read it from the cache while the network is off.
 *
 * That lets a single sw.js file serve many apps; the app controls
 * which files are precached by supplying its own manifest.
 *
 * No third-party URLs, no new dependencies.
 *
 * Updates (REQ-41, finding F14): the shell is served cache-first, so the
 * version number inside it can never reveal a new release. On every
 * navigation the worker therefore asks the network for shell-manifest.json
 * (cache: 'no-store', 3 s limit). If its version differs from the cached one,
 * it precaches the new shell, switches to it, deletes the older shell caches
 * and answers the navigation from the new cache. If the manifest cannot be
 * had in time (offline, slow), the cached version is served as before. The
 * check uses the worker's own fetch, so the page's network counter never
 * sees it.
 *
 * REQ-29, REQ-30, REQ-31, REQ-39, REQ-41, REQ-42
 */

/* global self, caches */

import {
  cacheName,
  parseCachePrefix,
  prefixOfCacheName,
  chooseCachedManifest,
  handleInstall,
  handleActivate,
  handleFetch,
  updateShellIfChanged,
} from './sw-core.js';

// ─── State ───────────────────────────────────────────────────────────────────
//
// Set by install, or restored from the cached manifest when the browser
// restarted the worker (install and activate do not run again then).

let _currentCacheName = '';
let _version = '';
/** Cache prefix of this worker (REQ-42): from the manifest, else the default. */
let _prefix = parseCachePrefix(undefined);
let _shellUrls = [];
let _swOrigin = '';
/** @type {Promise<void>|null} */
let _restoring = null;
/** The update check that is running, shared by all navigations (REQ-41). */
/** @type {Promise<void>|null} */
let _updating = null;

function _manifestUrl() {
  // The manifest lives next to the service worker URL.
  return new URL('shell-manifest.json', self.location.href).href;
}

function _isManifest(manifest) {
  return Boolean(manifest) && typeof manifest === 'object'
    && Boolean(manifest.version) && Array.isArray(manifest.shellUrls);
}

/**
 * The manifest to restore from, read from the caches (REQ-42 item 5), or null.
 * Not `caches.match`: it returns the oldest match, and a cache of the former
 * naming (left in place) holds an older manifest of this same file.
 */
async function _cachedManifest() {
  const manifestUrl = _manifestUrl();
  const candidates = [];
  for (const name of await caches.keys()) {
    try {
      const hit = await (await caches.open(name)).match(manifestUrl);
      if (!hit) continue;
      const manifest = await hit.json();
      if (_isManifest(manifest)) candidates.push({ cacheName: name, manifest });
    } catch {
      // A cache that cannot be read or holds no JSON is not a candidate.
    }
  }
  return chooseCachedManifest(candidates);
}

async function _loadManifest({ preferCache = false } = {}) {
  if (preferCache) {
    const cached = await _cachedManifest();
    if (cached) return cached;
  }
  const response = await self.fetch(_manifestUrl());
  if (!response.ok) {
    throw new Error(`[kit/offline/sw] Could not load shell manifest (${response.status})`);
  }
  const manifest = await response.json();
  if (!_isManifest(manifest)) {
    throw new Error('[kit/offline/sw] shell-manifest.json must have {version, shellUrls}');
  }
  return manifest;
}

/** Absolute shell URLs of a manifest; the manifest itself is always one. */
function _shellUrlsOf(manifest) {
  const manifestUrl = _manifestUrl();
  const urls = manifest.shellUrls.map(
    (entry) => new URL(entry, self.location.href).href,
  );
  if (!urls.includes(manifestUrl)) urls.push(manifestUrl);
  return urls;
}

function _applyManifest(manifest) {
  _swOrigin = new URL(self.location.href).origin;
  _shellUrls = _shellUrlsOf(manifest);
  _version = String(manifest.version);
  _prefix = parseCachePrefix(manifest.cachePrefix);
  _currentCacheName = cacheName(manifest.version, _prefix);
}

/** Make sure the state is set; restore it from the cache after a restart. */
function _ensureState() {
  if (_currentCacheName) return Promise.resolve();
  if (!_restoring) {
    _restoring = _loadManifest({ preferCache: true })
      .then(_applyManifest)
      .finally(() => { _restoring = null; });
  }
  return _restoring;
}

// ─── Install ─────────────────────────────────────────────────────────────────

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      _applyManifest(await _loadManifest());

      await handleInstall({
        caches,
        name: _currentCacheName,
        shellUrls: _shellUrls,
        fetchImpl: self.fetch.bind(self),
      });

      // Skip waiting so the new worker activates immediately after install.
      self.skipWaiting();
    })(),
  );
});

// ─── Activate ────────────────────────────────────────────────────────────────

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Without a known current name, handleActivate would delete every
      // shell cache, so skip the clean-up when the state cannot be restored.
      try {
        await _ensureState();
        await handleActivate({ caches, currentName: _currentCacheName, prefix: _prefix });
      } catch (err) {
        console.warn('[kit/offline/sw] activate: stale caches not cleaned:', err);
      }
      // Claim all existing clients so the activated worker controls them
      // without a page reload.
      await self.clients.claim();
    })(),
  );
});

// ─── Update check (REQ-41, finding F14) ──────────────────────────────────────

/**
 * Ask the network for the manifest. When its version differs from the one
 * served, precache the new shell, switch to it, then delete the older shell
 * caches. Never throws: on any failure the cached version stays in use.
 * Navigations that arrive while a check runs wait for the same one.
 *
 * @returns {Promise<void>}
 */
function _checkForUpdate() {
  if (!_updating) {
    _updating = (async () => {
      try {
        const next = await updateShellIfChanged({
          caches,
          fetchImpl: self.fetch.bind(self),
          manifestUrl: _manifestUrl(),
          currentVersion: _version,
          toShellUrls: _shellUrlsOf,
        });
        if (!next) return;
        // Precached: switch first, then delete what is older. The new cache
        // name carries the prefix of the new manifest (REQ-42); only older
        // caches of that prefix are deleted.
        _shellUrls = next.shellUrls;
        _version = next.version;
        _currentCacheName = next.name;
        _prefix = prefixOfCacheName(next.name, next.version);
        try {
          await handleActivate({ caches, currentName: next.name, prefix: _prefix });
        } catch (err) {
          console.warn('[kit/offline/sw] update: old shell caches not deleted:', err);
        }
      } catch (err) {
        console.warn('[kit/offline/sw] update check failed:', err);
      }
    })().finally(() => { _updating = null; });
  }
  return _updating;
}

// ─── Fetch ───────────────────────────────────────────────────────────────────

self.addEventListener('fetch', (event) => {
  // Only intercept GET requests.
  if (event.request.method !== 'GET') return;

  event.respondWith(
    (async () => {
      try {
        await _ensureState();
      } catch {
        // No manifest available: nothing is a shell URL, fall through below.
      }
      // A page load: make sure the shell is the current version before the
      // page asks for its files, so one load never mixes two versions.
      if (event.request.mode === 'navigate' && _currentCacheName) {
        await _checkForUpdate();
      }
      const result = await handleFetch({
        caches,
        request: event.request,
        fetchImpl: self.fetch.bind(self),
        name: _currentCacheName,
        shellUrls: _shellUrls,
        origin: _swOrigin,
      });
      // null means passthrough — fall through to the network.
      return result ?? self.fetch(event.request);
    })(),
  );
});
