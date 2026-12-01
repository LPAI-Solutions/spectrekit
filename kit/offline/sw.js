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
 *    "spectrekit-shell-v<version>" contains the shell files.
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
 *     "shellUrls": ["./", "./index.html", "../../kit/boot.js", ...]
 *   }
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
 * REQ-29, REQ-30, REQ-31
 */

/* global self, caches */

import {
  cacheName,
  handleInstall,
  handleActivate,
  handleFetch,
} from './sw-core.js';

// ─── State ───────────────────────────────────────────────────────────────────
//
// Set by install, or restored from the cached manifest when the browser
// restarted the worker (install and activate do not run again then).

let _currentCacheName = '';
let _shellUrls = [];
let _swOrigin = '';
/** @type {Promise<void>|null} */
let _restoring = null;

function _manifestUrl() {
  // The manifest lives next to the service worker URL.
  return new URL('shell-manifest.json', self.location.href).href;
}

async function _loadManifest({ preferCache = false } = {}) {
  const manifestUrl = _manifestUrl();
  let response = preferCache ? await caches.match(manifestUrl) : undefined;
  if (!response) response = await self.fetch(manifestUrl);
  if (!response.ok) {
    throw new Error(`[kit/offline/sw] Could not load shell manifest (${response.status})`);
  }
  const manifest = await response.json();
  if (!manifest.version || !Array.isArray(manifest.shellUrls)) {
    throw new Error('[kit/offline/sw] shell-manifest.json must have {version, shellUrls}');
  }
  return manifest;
}

function _applyManifest(manifest) {
  const manifestUrl = _manifestUrl();
  const urls = manifest.shellUrls.map(
    (entry) => new URL(entry, self.location.href).href,
  );
  if (!urls.includes(manifestUrl)) urls.push(manifestUrl);
  _swOrigin = new URL(self.location.href).origin;
  _shellUrls = urls;
  _currentCacheName = cacheName(manifest.version);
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
        await handleActivate({ caches, currentName: _currentCacheName });
      } catch (err) {
        console.warn('[kit/offline/sw] activate: stale caches not cleaned:', err);
      }
      // Claim all existing clients so the activated worker controls them
      // without a page reload.
      await self.clients.claim();
    })(),
  );
});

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
