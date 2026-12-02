/**
 * tests/offline-update.test.js — a returning visitor gets the current version
 * (browser finding F14).
 *
 * REQ-41, AC-56 – AC-63, P-16 (spectrekit-core). The team step AC-64 needs a
 * real Chrome profile and is not tested here.
 *
 * The worker (kit/offline/sw.js) is evaluated with a fake worker global, a fake
 * CacheStorage and a fake server whose version, online state and manifest
 * answers the tests control. The new core functions are used through a
 * namespace import, so that against the old kit/offline each test fails on its
 * own instead of the whole file failing at import.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';

import * as core from '../kit/offline/sw-core.js';
import { install as installNet, getTotals, reset as resetNet } from '../kit/net/index.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const FROM_CACHE = 'x-spectrekit-from-cache';

const ORIGIN = 'http://localhost:8080';
const APP = `${ORIGIN}/apps/demo`;
const PAGE = `${APP}/`;
const INDEX = `${APP}/index.html`;
const MAIN = `${APP}/main.js`;
const MANIFEST_URL = `${APP}/shell-manifest.json`;
const SW_URL = `${APP}/sw.js?v=1`;
const SHELL_ENTRIES = ['./', './index.html', './main.js', './shell-manifest.json'];

const flush = () => new Promise((resolve) => setImmediate(resolve));
const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ─── Fakes ───────────────────────────────────────────────────────────────────

/** In-memory CacheStorage. Entries are kept as text; match gives a fresh Response. */
function makeCaches() {
  /** @type {Map<string, Map<string, string>>} */
  const store = new Map();
  const cacheFor = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const entries = store.get(name);
    return {
      async put(url, response) { entries.set(url, await response.text()); },
      async match(url) { return entries.has(url) ? new Response(entries.get(url)) : undefined; },
    };
  };
  return {
    store,
    open: async (name) => cacheFor(name),
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    match: async (url) => {
      for (const entries of store.values()) {
        if (entries.has(url)) return new Response(entries.get(url));
      }
      return undefined;
    },
  };
}

const shellCaches = async (caches) =>
  (await caches.keys()).filter((n) => n.startsWith('spectrekit-shell-v'));

/**
 * A server whose files are "v<version>:<url>". `manifestMode` changes the
 * answer for the manifest: 'ok' | 'hang' | 'error' | 'garbage' | 'nomanifest'.
 * Every request is recorded with its init (cache mode, signal).
 */
function makeServer(version) {
  const server = {
    version,
    online: true,
    manifestMode: 'ok',
    failUrl: null,
    requests: [],
    async fetch(input, init = {}) {
      const url = typeof input === 'string' ? input : input.url;
      server.requests.push({ url, init });
      if (!server.online) throw new TypeError('Failed to fetch (offline)');
      if (url === server.failUrl) return new Response('boom', { status: 500 });
      if (url === MANIFEST_URL) {
        switch (server.manifestMode) {
          case 'hang':
            return new Promise((_, reject) => {
              init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
            });
          case 'error': return new Response('unavailable', { status: 503 });
          case 'garbage': return new Response('<html>not json</html>');
          case 'nomanifest': return new Response(JSON.stringify({ hello: 'world' }));
          default:
            return new Response(JSON.stringify({
              version: String(server.version),
              shellUrls: SHELL_ENTRIES,
            }));
        }
      }
      return new Response(`v${server.version}:${url}`);
    },
    manifestChecks: () => server.requests.filter((r) => r.url === MANIFEST_URL),
    precaches: () => server.requests.filter((r) => r.init?.cache === 'reload'),
  };
  return server;
}

let instanceCounter = 0;

/** Evaluate kit/offline/sw.js once with a fake worker global. */
async function startWorker({ caches, server }) {
  const listeners = {};
  const fake = {
    location: { href: SW_URL },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fetch: (input, init) => server.fetch(input, init),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
  };
  const point = () => { globalThis.self = fake; globalThis.caches = caches; };
  point();
  instanceCounter += 1;
  await import(new URL(`../kit/offline/sw.js?update-test=${instanceCounter}`, import.meta.url).href);

  const run = async (type) => {
    point();
    let pending;
    listeners[type]({ waitUntil: (p) => { pending = p; } });
    await pending;
  };
  const dispatch = (url, mode) => {
    point();
    let answer;
    listeners.fetch({ request: { method: 'GET', url, mode }, respondWith: (p) => { answer = p; } });
    return Promise.resolve(answer);
  };
  const navigate = (url) => dispatch(url, 'navigate');
  const get = (url) => dispatch(url, 'cors');

  /** One page load: the navigation, then the two files the page loads. */
  const load = async () => {
    const answers = [await navigate(PAGE), await get(INDEX), await get(MAIN)];
    return Promise.all(answers.map(async (r) => ({
      text: await r.text(),
      marked: r.headers.get(FROM_CACHE),
    })));
  };

  return {
    install: () => run('install'),
    activate: () => run('activate'),
    navigate,
    get,
    load,
  };
}

/** A worker that has installed and activated at server version `version`. */
async function setup(version = 8) {
  const caches = makeCaches();
  const server = makeServer(version);
  const worker = await startWorker({ caches, server });
  await worker.install();
  await worker.activate();
  server.requests.length = 0;
  return { caches, server, worker };
}

const versionOf = (text) => {
  const m = /^v(\d+):/.exec(text);
  assert.ok(m, `body "${text}" is a versioned file`);
  return Number(m[1]);
};

const keep = {};
before(() => { for (const k of ['self', 'caches', 'fetch']) keep[k] = globalThis[k]; });
after(() => {
  for (const k of ['self', 'caches', 'fetch']) {
    if (keep[k] === undefined) delete globalThis[k];
    else globalThis[k] = keep[k];
  }
});

// ─── Core functions ──────────────────────────────────────────────────────────

describe('fetchNetworkManifest (REQ-41)', () => {
  const fakeTimers = () => {
    const t = { delays: [], cbs: [], cleared: [] };
    t.set = (cb, ms) => { t.cbs.push(cb); t.delays.push(ms); return t.cbs.length; };
    t.clear = (id) => { t.cleared.push(id); };
    return t;
  };
  const manifestResponse = () =>
    new Response(JSON.stringify({ version: '9', shellUrls: ['./'] }));

  it('the limit is 3000 ms', () => {
    assert.equal(core.MANIFEST_TIMEOUT_MS, 3000);
  });

  it('asks with cache no-store and a 3000 ms timer, and clears the timer', async () => {
    const t = fakeTimers();
    const calls = [];
    const manifest = await core.fetchNetworkManifest({
      fetchImpl: async (url, init) => { calls.push({ url, init }); return manifestResponse(); },
      manifestUrl: MANIFEST_URL,
      setTimer: t.set,
      clearTimer: t.clear,
    });
    assert.deepEqual(manifest, { version: '9', shellUrls: ['./'] });
    assert.equal(calls[0].url, MANIFEST_URL);
    assert.equal(calls[0].init.cache, 'no-store');
    assert.deepEqual(t.delays, [3000]);
    assert.deepEqual(t.cleared, [1]);
  });

  it('gives null when the timer fires first, and aborts the request', async () => {
    const t = fakeTimers();
    let signal;
    const result = core.fetchNetworkManifest({
      fetchImpl: (url, init) => { signal = init.signal; return new Promise(() => {}); },
      manifestUrl: MANIFEST_URL,
      setTimer: t.set,
      clearTimer: t.clear,
    });
    await flush();
    assert.deepEqual(t.delays, [3000]);
    t.cbs[0]();
    assert.equal(await result, null);
    assert.equal(signal?.aborted, true);
  });

  it('gives null (never throws) for a rejected fetch, an error status, bad JSON and a non-manifest', async () => {
    const t = fakeTimers();
    const answers = [
      async () => { throw new TypeError('offline'); },
      async () => new Response('x', { status: 503 }),
      async () => new Response('not json'),
      async () => new Response(JSON.stringify({ shellUrls: [] })),
      async () => new Response(JSON.stringify({ version: '9' })),
      async () => new Response('null'),
    ];
    for (const fetchImpl of answers) {
      const got = await core.fetchNetworkManifest({
        fetchImpl, manifestUrl: MANIFEST_URL, setTimer: t.set, clearTimer: t.clear,
      });
      assert.equal(got, null);
    }
  });
});

describe('updateShellIfChanged (REQ-41)', () => {
  const toShellUrls = (m) => m.shellUrls.map((e) => new URL(e, SW_URL).href);
  const timers = { setTimer: () => 1, clearTimer: () => {} };
  const server = (version, failUrl = null) => {
    const calls = [];
    return {
      calls,
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        if (url === failUrl) return new Response('boom', { status: 500 });
        if (url === MANIFEST_URL) {
          return new Response(JSON.stringify({ version, shellUrls: ['./', './main.js'] }));
        }
        return new Response(`v${version}:${url}`);
      },
    };
  };

  it('a different version is precached from the network, not the HTTP cache', async () => {
    const caches = makeCaches();
    const s = server('9');
    const next = await core.updateShellIfChanged({
      caches, fetchImpl: s.fetchImpl, manifestUrl: MANIFEST_URL,
      currentVersion: '8', toShellUrls, ...timers,
    });
    assert.deepEqual(next, {
      version: '9',
      name: 'spectrekit-shell-v9',
      shellUrls: [PAGE, MAIN],
    });
    assert.deepEqual([...caches.store.get('spectrekit-shell-v9').keys()].sort(), [MAIN, PAGE].sort());
    const files = s.calls.slice(1);
    assert.ok(files.length > 0 && files.every((c) => c.init?.cache === 'reload'));
  });

  it('the same version gives null and no precache', async () => {
    const caches = makeCaches();
    const s = server('8');
    const next = await core.updateShellIfChanged({
      caches, fetchImpl: s.fetchImpl, manifestUrl: MANIFEST_URL,
      currentVersion: '8', toShellUrls, ...timers,
    });
    assert.equal(next, null);
    assert.equal(s.calls.length, 1, 'only the manifest check');
    assert.deepEqual(await caches.keys(), []);
  });

  it('a failing precache gives null and leaves no new cache', async () => {
    const caches = makeCaches();
    await caches.open('spectrekit-shell-v8');
    const s = server('9', MAIN);
    const next = await core.updateShellIfChanged({
      caches, fetchImpl: s.fetchImpl, manifestUrl: MANIFEST_URL,
      currentVersion: '8', toShellUrls, ...timers,
    });
    assert.equal(next, null);
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);
  });
});

// ─── The worker ──────────────────────────────────────────────────────────────

describe('worker: update on navigation (REQ-41)', () => {
  it('AC-56: cached "8", network "9": navigation and its files are version 9, old cache deleted', async () => {
    const { caches, server, worker } = await setup(8);
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);

    server.version = 9;
    const [nav, index, main] = await worker.load();

    assert.equal(nav.text, `v9:${PAGE}`);
    assert.equal(index.text, `v9:${INDEX}`);
    assert.equal(main.text, `v9:${MAIN}`);
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v9']);
    assert.equal(JSON.parse(caches.store.get('spectrekit-shell-v9').get(MANIFEST_URL)).version, '9');

    const check = server.manifestChecks()[0];
    assert.equal(check.init.cache, 'no-store', 'the check bypasses every cache');
    assert.ok(server.precaches().length >= SHELL_ENTRIES.length, 'new shell fetched past the HTTP cache');

    // The next load needs no precache.
    server.requests.length = 0;
    const again = await worker.load();
    assert.ok(again.every((a) => versionOf(a.text) === 9));
    assert.equal(server.precaches().length, 0);
  });

  it('AC-57: equal versions: no precache, nothing deleted, only the manifest check', async () => {
    const { caches, server, worker } = await setup(8);
    const answers = await worker.load();
    assert.ok(answers.every((a) => versionOf(a.text) === 8));
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);
    assert.equal(server.requests.length, 1, 'one navigation, one request');
    assert.equal(server.requests[0].url, MANIFEST_URL);
    assert.equal(server.requests[0].init.cache, 'no-store');
  });

  for (const mode of ['error', 'garbage', 'nomanifest']) {
    it(`AC-58: manifest answer "${mode}": cached version served, nothing deleted`, async () => {
      const { caches, server, worker } = await setup(8);
      server.version = 9;
      server.manifestMode = mode;
      const answers = await worker.load();
      assert.ok(answers.every((a) => versionOf(a.text) === 8));
      assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);
      assert.equal(server.precaches().length, 0);
    });
  }

  it('AC-58: manifest request rejects: cached version served, nothing deleted', async () => {
    const { caches, server, worker } = await setup(8);
    server.version = 9;
    server.online = false;
    const answers = await worker.load();
    assert.ok(answers.every((a) => versionOf(a.text) === 8));
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);
    assert.ok(server.manifestChecks().length >= 1, 'the check was tried');
  });

  it('AC-58: manifest takes longer than 3 s (not before): cached version served, nothing deleted', async (t) => {
    const { caches, server, worker } = await setup(8);
    server.version = 9;
    server.manifestMode = 'hang';

    t.mock.timers.enable({ apis: ['setTimeout'] });
    let settled = false;
    const answer = worker.navigate(PAGE).then((r) => { settled = true; return r; });
    await flush();
    t.mock.timers.tick(2999);
    await flush();
    assert.equal(settled, false, 'still waiting at 2999 ms');
    t.mock.timers.tick(1);
    const response = await answer;

    assert.equal(await response.text(), `v8:${PAGE}`);
    assert.equal(response.headers.get(FROM_CACHE), '1');
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);
    assert.equal(server.precaches().length, 0);
  });

  it('AC-59: a failing precache serves the cached version, removes the new cache, deletes nothing else, and the next load retries', async () => {
    const { caches, server, worker } = await setup(8);
    await (await caches.open('transformers-cache')).put(`${ORIGIN}/model.bin`, new Response('m'));
    server.version = 9;
    server.failUrl = MAIN;

    const failed = await worker.load();
    assert.ok(failed.every((a) => versionOf(a.text) === 8));
    assert.deepEqual((await caches.keys()).sort(), ['spectrekit-shell-v8', 'transformers-cache']);

    server.failUrl = null;
    const retried = await worker.load();
    assert.ok(retried.every((a) => versionOf(a.text) === 9));
    assert.deepEqual((await caches.keys()).sort(), ['spectrekit-shell-v9', 'transformers-cache']);
  });

  it('AC-60: offline reload works, every shell answer is marked, and the page counter stays at 0', async () => {
    const { server, worker } = await setup(8);
    server.version = 9;
    const online = await worker.load();
    assert.ok(online.every((a) => versionOf(a.text) === 9 && a.marked === '1'), 'also after an update');

    // The page's own fetch goes through kit/net and then to the worker.
    globalThis.fetch = (input) => worker.get(typeof input === 'string' ? input : input.url);
    installNet();
    const pageFetch = globalThis.fetch;

    resetNet();
    await pageFetch('https://huggingface.co/model.bin'); // a real network answer is counted
    await flush();
    assert.equal(getTotals().requestCount, 1, 'the counter works');

    resetNet();
    server.requests.length = 0;
    server.online = false;
    const offline = await worker.load();
    await pageFetch(MAIN);
    await flush();

    assert.ok(offline.every((a) => versionOf(a.text) === 9 && a.marked === '1'));
    assert.ok(server.manifestChecks().length >= 1, 'the check ran and failed');
    assert.equal(getTotals().requestCount, 0, 'neither the manifest check nor the shell answers are counted');
  });

  it('AC-61: a cache that is not a shell cache survives an update', async () => {
    const { caches, server, worker } = await setup(8);
    await (await caches.open('transformers-cache')).put(`${ORIGIN}/model.bin`, new Response('m'));
    server.version = 9;
    await worker.load();
    assert.deepEqual((await caches.keys()).sort(), ['spectrekit-shell-v9', 'transformers-cache']);
    assert.equal(caches.store.get('transformers-cache').get(`${ORIGIN}/model.bin`), 'm');
  });

  it('AC-62: a request that is not a navigation causes no manifest request', async () => {
    const { caches, server, worker } = await setup(8);
    server.version = 9;
    const answer = await worker.get(MAIN);
    assert.equal(await answer.text(), `v8:${MAIN}`);
    assert.equal(server.requests.length, 0);
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);
  });

  it('AC-62: two navigations at the same time cause one precache', async () => {
    const { caches, server, worker } = await setup(8);
    server.version = 9;
    const [a, b] = await Promise.all([worker.navigate(PAGE), worker.navigate(INDEX)]);
    assert.equal(await a.text(), `v9:${PAGE}`);
    assert.equal(await b.text(), `v9:${INDEX}`);
    assert.equal(server.precaches().filter((r) => r.url === MAIN).length, 1);
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v9']);
  });

  it('AC-62: a navigation to an address that is not in the shell (?diag=1) is checked too', async () => {
    const { caches, server, worker } = await setup(8);
    server.version = 9;
    const page = await worker.navigate(`${PAGE}?diag=1`);
    assert.equal(await page.text(), `v9:${PAGE}?diag=1`);
    assert.ok(server.manifestChecks().length >= 1);
    const main = await worker.get(MAIN);
    assert.equal(await main.text(), `v9:${MAIN}`, 'its files are version 9 as well');
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v9']);
  });

  it('a worker restarted without an install event still updates', async () => {
    const { caches, server } = await setup(8);
    const restarted = await startWorker({ caches, server });
    server.version = 9;
    const answers = await restarted.load();
    assert.ok(answers.every((a) => versionOf(a.text) === 9));
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v9']);
  });
});

// ─── Property ────────────────────────────────────────────────────────────────

describe('worker: property P-16', () => {
  it('P-16: every load is served from one version; online loads from the newest, offline loads from the last cached one', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('deploy', 'online', 'offline', 'restart'), { maxLength: 14 }),
        async (ops) => {
          const caches = makeCaches();
          const server = makeServer(1);
          let worker = await startWorker({ caches, server });
          await worker.install();
          await worker.activate();
          let cached = 1;

          for (const op of ops) {
            if (op === 'deploy') { server.version += 1; continue; }
            if (op === 'restart') { worker = await startWorker({ caches, server }); continue; }

            server.online = op === 'online';
            const answers = await worker.load();
            const versions = new Set(answers.map((a) => versionOf(a.text)));
            assert.equal(versions.size, 1, `one version in one load, got ${[...versions]}`);
            const [served] = versions;
            if (op === 'online') {
              assert.equal(served, server.version, 'an online load gets the newest version');
              cached = served;
            } else {
              assert.equal(served, cached, 'an offline load gets the last cached version');
            }
            assert.ok(answers.every((a) => a.marked === '1'), 'shell answers keep the cache mark');
            assert.deepEqual(await shellCaches(caches), [`spectrekit-shell-v${cached}`]);
          }
        },
      ),
      { numRuns: 40 },
    );
  });
});

// ─── Versions and sources ────────────────────────────────────────────────────

describe('apps and sources (REQ-41)', () => {
  for (const [app, min] of [['find-by-voice', 13], ['haunted-mirror', 7]]) {
    it(`AC-63: ${app}: OFFLINE_VERSION and manifest version are equal and at least "${min}"`, () => {
      const manifest = JSON.parse(readFileSync(path.join(ROOT, 'apps', app, 'shell-manifest.json'), 'utf8'));
      const main = readFileSync(path.join(ROOT, 'apps', app, 'main.js'), 'utf8');
      const m = /export const OFFLINE_VERSION = '([^']+)'/.exec(main);
      assert.ok(m, 'main.js exports OFFLINE_VERSION');
      assert.equal(m[1], manifest.version);
      assert.ok(Number(manifest.version) >= min, `version ${manifest.version} >= ${min}`);
    });
  }

  it('AC-63: kit/offline has no URL in code (comments are not checked)', () => {
    for (const file of ['sw.js', 'sw-core.js', 'register.js']) {
      const code = stripComments(readFileSync(path.join(ROOT, 'kit/offline', file), 'utf8'));
      assert.doesNotMatch(code, /https?:\/\//, `${file} has no http(s) URL`);
    }
  });
});
