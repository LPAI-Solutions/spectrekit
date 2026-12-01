/**
 * tests/offline.test.js
 *
 * Tests for kit/offline/ — service worker and CacheStorage layer.
 *
 * AC-35: After a warm (all-cached) shell, the kit/net request counter stays 0.
 * AC-36: Real reload offline in a browser — cannot run in node; see the
 *        manual check list at the top of kit/offline/sw.js.
 * AC-37: A shell request is answered from cache without calling fetch.
 * AC-38: After warm cache, requestCount (via getTotals) stays 0.
 *
 * Property tests:
 *   P-sw-1: cacheName is versioned and differs between distinct versions.
 *   P-sw-2: routeFor returns 'shell-cache-first' for every URL in shellUrls,
 *            regardless of path, and 'passthrough' for cross-origin URLs.
 *   P-sw-3: staleCaches never includes the current cache name.
 *
 * Uses node:test, node:assert, and fast-check.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
  cacheName,
  routeFor,
  staleCaches,
  handleInstall,
  handleActivate,
  handleFetch,
} from '../kit/offline/sw-core.js';

import { registerOffline } from '../kit/offline/register.js';

import { getTotals, reset } from '../kit/net/index.js';

// ─── Fake CacheStorage ───────────────────────────────────────────────────────

/**
 * Minimal in-memory CacheStorage fake.
 *
 * Implements only the methods used by sw-core:
 *   open(name)   → Cache  (created on demand)
 *   keys()       → string[]
 *   delete(name) → void
 *
 * Each Cache implements:
 *   put(url, response)
 *   match(url) → Response | undefined
 */
function makeFakeCaches() {
  /** @type {Map<string, Map<string, Response>>} */
  const store = new Map();

  function getCache(name) {
    if (!store.has(name)) store.set(name, new Map());
    return {
      async put(url, response) { store.get(name).set(url, response); },
      async match(url) { return store.get(name).get(url); },
    };
  }

  return {
    async open(name) { return getCache(name); },
    async keys() { return [...store.keys()]; },
    async delete(name) { store.delete(name); },
    /** Test helper: expose internal store */
    _store: store,
  };
}

/**
 * Build a minimal ok Response for a given body string.
 * @param {string} body
 * @returns {Response}
 */
function okResponse(body = 'ok') {
  return new Response(body, { status: 200 });
}

// ─── cacheName ───────────────────────────────────────────────────────────────

describe('cacheName()', () => {
  it('includes the version', () => {
    assert.ok(cacheName('1').includes('1'));
    assert.ok(cacheName('abc').includes('abc'));
  });

  it('P-sw-1: different versions produce different names', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }),
        fc.string({ minLength: 1 }),
        (v1, v2) => {
          if (v1 === v2) return true; // skip equal pairs
          return cacheName(v1) !== cacheName(v2);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('same version always returns the same name', () => {
    assert.equal(cacheName('7'), cacheName('7'));
  });
});

// ─── routeFor ────────────────────────────────────────────────────────────────

/** Own origin used throughout routing tests. */
const OWN_ORIGIN = 'http://localhost:8080';

describe('routeFor()', () => {
  it('returns shell-cache-first for a URL that is in shellUrls', () => {
    const url = `${OWN_ORIGIN}/index.html`;
    const result = routeFor(url, { shellUrls: [url], origin: OWN_ORIGIN });
    assert.equal(result, 'shell-cache-first');
  });

  it('returns passthrough for a same-origin URL not in shellUrls', () => {
    const result = routeFor(`${OWN_ORIGIN}/other.html`, {
      shellUrls: [`${OWN_ORIGIN}/index.html`],
      origin: OWN_ORIGIN,
    });
    assert.equal(result, 'passthrough');
  });

  it('P-sw-2a: shell-cache-first for every URL in shellUrls', () => {
    fc.assert(
      fc.property(
        // Generate a list of URL-safe path segments
        fc.array(
          fc.stringMatching(/^[a-z0-9_-]{1,20}$/),
          { minLength: 1, maxLength: 10 },
        ),
        (segments) => {
          const urls = segments.map((s) => `${OWN_ORIGIN}/${s}.js`);
          for (const u of urls) {
            const route = routeFor(u, { shellUrls: urls, origin: OWN_ORIGIN });
            if (route !== 'shell-cache-first') return false;
          }
          return true;
        },
      ),
      { numRuns: 200 },
    );
  });

  it('P-sw-2b: passthrough for cross-origin URLs regardless of path', () => {
    // Even if somehow a cross-origin URL is not in shellUrls, it must be passthrough.
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9_-]{1,20}$/),
        (path) => {
          const url = `http://cdn.test/${path}`;
          const route = routeFor(url, { shellUrls: [], origin: OWN_ORIGIN });
          return route === 'passthrough';
        },
      ),
      { numRuns: 200 },
    );
  });

  it('cross-origin model CDN URL is passthrough (models never re-cached)', () => {
    // Hugging Face model URL must pass through; transformers.js caches it.
    const modelUrl = 'https://cdn-lfs.huggingface.co/model.bin';
    const result = routeFor(modelUrl, {
      shellUrls: [`${OWN_ORIGIN}/index.html`],
      origin: OWN_ORIGIN,
    });
    assert.equal(result, 'passthrough');
  });
});

// ─── staleCaches ─────────────────────────────────────────────────────────────

describe('staleCaches()', () => {
  it('excludes the current name', () => {
    const current = cacheName('3');
    const all = [cacheName('1'), cacheName('2'), current];
    assert.ok(!staleCaches(all, current).includes(current));
  });

  it('returns older shell caches', () => {
    const current = cacheName('3');
    const all = [cacheName('1'), cacheName('2'), current];
    const stale = staleCaches(all, current);
    assert.deepEqual(stale, [cacheName('1'), cacheName('2')]);
  });

  it('ignores caches not belonging to the shell prefix', () => {
    const current = cacheName('2');
    const all = [
      cacheName('1'),
      current,
      'transformers-cache',           // transformers.js model cache
      'workbox-precache-v2',           // hypothetical third-party cache
    ];
    const stale = staleCaches(all, current);
    assert.ok(!stale.includes('transformers-cache'));
    assert.ok(!stale.includes('workbox-precache-v2'));
  });

  it('returns empty array when there are no stale caches', () => {
    const current = cacheName('1');
    assert.deepEqual(staleCaches([current], current), []);
  });

  it('P-sw-3: staleCaches never includes the current name', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 20 }), { minLength: 0, maxLength: 15 }),
        fc.string({ minLength: 1, maxLength: 20 }),
        (names, version) => {
          const current = cacheName(version);
          const stale = staleCaches([...names, current], current);
          return !stale.includes(current);
        },
      ),
      { numRuns: 300 },
    );
  });
});

// ─── handleInstall / handleFetch (AC-37) ────────────────────────────────────

describe('handleInstall and handleFetch (AC-37)', () => {
  it('AC-37: a shell request is served from cache without calling fetch', async () => {
    const fakeCaches = makeFakeCaches();
    const shellUrl = `${OWN_ORIGIN}/app.js`;
    const name = cacheName('1');
    let fetchCallCount = 0;

    const fetchImpl = async (url) => {
      fetchCallCount++;
      return okResponse(`content of ${url}`);
    };

    // 1. Precache during install.
    await handleInstall({
      caches: fakeCaches,
      name,
      shellUrls: [shellUrl],
      fetchImpl,
    });
    assert.equal(fetchCallCount, 1, 'install should fetch the shell URL once');
    fetchCallCount = 0; // reset

    // 2. Simulate a fetch event — cache should be warm, fetch must NOT be called.
    const response = await handleFetch({
      caches: fakeCaches,
      request: { url: shellUrl, method: 'GET' },
      fetchImpl,
      name,
      shellUrls: [shellUrl],
      origin: OWN_ORIGIN,
    });

    assert.ok(response, 'should get a response');
    assert.equal(fetchCallCount, 0, 'fetch must not be called for a cached shell URL (AC-37)');
  });

  it('a passthrough URL returns null (network path not intercepted)', async () => {
    const fakeCaches = makeFakeCaches();
    const name = cacheName('1');
    let fetchCalled = false;

    const result = await handleFetch({
      caches: fakeCaches,
      request: { url: 'http://cdn.test/model.bin' },
      fetchImpl: async () => { fetchCalled = true; return okResponse(); },
      name,
      shellUrls: [`${OWN_ORIGIN}/app.js`],
      origin: OWN_ORIGIN,
    });

    assert.equal(result, null, 'cross-origin request must return null (passthrough)');
    assert.equal(fetchCalled, false);
  });
});

// ─── handleActivate ──────────────────────────────────────────────────────────

describe('handleActivate()', () => {
  it('deletes stale shell caches and returns their names', async () => {
    const fakeCaches = makeFakeCaches();
    // Prime two old caches.
    await (await fakeCaches.open(cacheName('1'))).put('/x', okResponse());
    await (await fakeCaches.open(cacheName('2'))).put('/y', okResponse());
    const current = cacheName('3');
    await (await fakeCaches.open(current)).put('/z', okResponse());

    const deleted = await handleActivate({ caches: fakeCaches, currentName: current });

    assert.ok(deleted.includes(cacheName('1')));
    assert.ok(deleted.includes(cacheName('2')));
    assert.ok(!deleted.includes(current));
    // current cache still exists
    const remaining = await fakeCaches.keys();
    assert.ok(remaining.includes(current));
    assert.ok(!remaining.includes(cacheName('1')));
  });
});

// ─── AC-35 / AC-38: kit/net counter stays 0 after warm cache ────────────────
//
// We simulate a service worker that intercepts all shell fetches from cache
// (via handleFetch), thereby never calling the real fetch. Because the kit/net
// counter only records calls that go through globalThis.fetch (the wrapped
// version installed by kit/net/install()), a warm cache that bypasses fetch
// must leave requestCount at 0.
//
// We do NOT call globalThis.fetch at all in this test — we just confirm that
// handleFetch returns a cache hit without reaching the fetchImpl, and then
// verify that kit/net still shows 0 (no request was recorded).

describe('AC-35 / AC-38: net counter stays 0 with warm cache', () => {
  beforeEach(() => reset());

  it('AC-35: kit/net requestCount is 0 when shell is served entirely from cache', async () => {
    const fakeCaches = makeFakeCaches();
    const shellUrl = `${OWN_ORIGIN}/index.html`;
    const name = cacheName('1');

    // Prime the cache (simulating post-install state) — do it directly
    // without going through kit/net so this population doesn't count.
    const cache = await fakeCaches.open(name);
    await cache.put(shellUrl, okResponse('<html>'));

    // kit/net counter should be 0 at this point.
    assert.equal(getTotals().requestCount, 0);

    let fetchCalled = false;
    const response = await handleFetch({
      caches: fakeCaches,
      request: { url: shellUrl },
      fetchImpl: async () => { fetchCalled = true; return okResponse(); },
      name,
      shellUrls: [shellUrl],
      origin: OWN_ORIGIN,
    });

    assert.ok(response, 'should return cached response');
    assert.equal(fetchCalled, false, 'fetchImpl must not be called (warm cache)');
    // kit/net counter is still 0: no globalThis.fetch was called.
    assert.equal(getTotals().requestCount, 0, 'AC-35: requestCount must be 0 (AC-38)');
  });

  it('AC-38: multiple warm cache hits leave requestCount at 0', async () => {
    const fakeCaches = makeFakeCaches();
    const name = cacheName('1');
    const shellUrls = [
      `${OWN_ORIGIN}/index.html`,
      `${OWN_ORIGIN}/kit/offline/sw-core.js`,
      `${OWN_ORIGIN}/vendor/ort-wasm.wasm`,
    ];

    // Pre-populate the cache.
    const cache = await fakeCaches.open(name);
    for (const url of shellUrls) {
      await cache.put(url, okResponse(url));
    }

    let fetchCalls = 0;
    for (const url of shellUrls) {
      await handleFetch({
        caches: fakeCaches,
        request: { url },
        fetchImpl: async () => { fetchCalls++; return okResponse(); },
        name,
        shellUrls,
        origin: OWN_ORIGIN,
      });
    }

    assert.equal(fetchCalls, 0, 'no network calls for warm shell');
    assert.equal(getTotals().requestCount, 0, 'AC-38: kit/net counter stays at 0');
  });
});

// ─── registerOffline ─────────────────────────────────────────────────────────

describe('registerOffline()', () => {
  it('returns null when serviceWorker is not in navigator', async () => {
    const result = await registerOffline({
      swUrl: '/kit/offline/sw.js',
      version: '1',
      navigatorImpl: {}, // no serviceWorker key
    });
    assert.equal(result, null);
  });

  it('returns null when navigatorImpl is not provided and globalThis.navigator has no serviceWorker', async () => {
    // Simulate a node environment where navigator is undefined.
    const result = await registerOffline({
      swUrl: '/kit/offline/sw.js',
      version: '1',
      navigatorImpl: null,
    });
    assert.equal(result, null);
  });

  it('calls serviceWorker.register with the versioned URL and module type', async () => {
    let registeredUrl = null;
    let registeredOptions = null;
    const fakeNav = {
      serviceWorker: {
        async register(url, options) {
          registeredUrl = url;
          registeredOptions = options;
          return { scope: '/' };
        },
      },
    };
    const reg = await registerOffline({
      swUrl: '/kit/offline/sw.js',
      version: '2',
      navigatorImpl: fakeNav,
    });
    assert.ok(reg, 'should return a registration');
    assert.ok(registeredUrl.includes('/kit/offline/sw.js'));
    assert.ok(registeredUrl.includes('v=2'), `expected v=2 in URL, got: ${registeredUrl}`);
    assert.equal(registeredOptions?.type, 'module', 'sw.js must be registered as an ES module');
  });

  it('returns null and does not throw when registration fails', async () => {
    const fakeNav = {
      serviceWorker: {
        async register() {
          throw new Error('Registration failed');
        },
      },
    };
    const result = await registerOffline({
      swUrl: '/kit/offline/sw.js',
      version: '1',
      navigatorImpl: fakeNav,
    });
    assert.equal(result, null, 'failed registration should return null, not throw');
  });
});
