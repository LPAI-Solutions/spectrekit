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
 * The app that registers this worker must provide a JSON manifest at
 * the same path as the worker, named 'shell-manifest.json', with the
 * shape:
 *
 *   {
 *     "version": "1",
 *     "shellUrls": ["/index.html", "/kit/offline/sw-core.js", ...]
 *   }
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

// ─── Bootstrap ───────────────────────────────────────────────────────────────

/** Resolved once during install; available for fetch events. */
let _currentCacheName = '';
let _shellUrls = [];
let _swOrigin = '';

async function _loadManifest() {
  // The manifest lives next to the service worker URL.
  const manifestUrl = new URL('shell-manifest.json', self.location.href).href;
  const response = await self.fetch(manifestUrl);
  if (!response.ok) {
    throw new Error(`[kit/offline/sw] Could not load shell manifest (${response.status})`);
  }
  const manifest = await response.json();
  if (!manifest.version || !Array.isArray(manifest.shellUrls)) {
    throw new Error('[kit/offline/sw] shell-manifest.json must have {version, shellUrls}');
  }
  return manifest;
}

// ─── Install ─────────────────────────────────────────────────────────────────

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const manifest = await _loadManifest();
      _swOrigin = new URL(self.location.href).origin;
      _shellUrls = manifest.shellUrls;
      _currentCacheName = cacheName(manifest.version);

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
      await handleActivate({ caches, currentName: _currentCacheName });
      // Claim all existing clients so the activated worker controls them
      // without a page reload.
      self.clients.claim();
    })(),
  );
});

// ─── Fetch ───────────────────────────────────────────────────────────────────

self.addEventListener('fetch', (event) => {
  // Only intercept GET requests.
  if (event.request.method !== 'GET') return;

  event.respondWith(
    (async () => {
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
