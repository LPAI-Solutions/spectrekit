/**
 * tests/offline-prefix.test.js: every service worker deletes only its own
 * shell caches (browser finding F15).
 *
 * REQ-42, AC-65 – AC-71, P-17, P-18 (spectrekit-core). The team step AC-72
 * needs a real Chrome profile and is not tested here.
 *
 * The new core functions are used through a namespace import, so that against
 * the old kit/offline each test fails on its own instead of the whole file
 * failing at import. The worker (kit/offline/sw.js) is evaluated with a fake
 * worker global, a fake CacheStorage and a fake site.
 *
 * Existing tests that change on purpose because of this change: the cache
 * name in tests/offline-apps.test.js (now the app's prefix), the copy list in
 * tests/pages-workflow.test.js (two more files).
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';

import * as core from '../kit/offline/sw-core.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const FROM_CACHE = 'x-spectrekit-from-cache';

const DEFAULT = 'spectrekit-shell-v';
const HM = 'spectrekit-hm-shell-v';
const FV = 'spectrekit-fv-shell-v';
const LANDING = 'spectrekit-landing-v';
const PREFIX_RE = /^[a-z0-9-]+-v$/;

// ─── parseCachePrefix (AC-65, P-17) ──────────────────────────────────────────

describe('parseCachePrefix (REQ-42, AC-65)', () => {
  it('the default prefix is spectrekit-shell-v', () => {
    assert.equal(core.DEFAULT_CACHE_PREFIX, DEFAULT);
  });

  it('returns a valid prefix unchanged', () => {
    for (const p of [HM, FV, LANDING, DEFAULT, 'a-v', 'x1-y2-v', '0-v', 'my-app-shell-v']) {
      assert.equal(core.parseCachePrefix(p), p, p);
    }
  });

  it('returns the default for a missing value', () => {
    assert.equal(core.parseCachePrefix(), DEFAULT);
    assert.equal(core.parseCachePrefix(undefined), DEFAULT);
    assert.equal(core.parseCachePrefix(null), DEFAULT);
  });

  it('returns the default for a value that is not a string', () => {
    for (const v of [7, true, false, {}, [], ['spectrekit-hm-shell-v'], () => HM, Symbol.iterator]) {
      assert.equal(core.parseCachePrefix(v), DEFAULT, String(typeof v));
    }
  });

  it('returns the default for junk and for wrong characters', () => {
    const junk = [
      '', '-v', 'v', 'shell', 'spectrekit-shell', 'spectrekit-shell-v1',
      'Spectrekit-shell-v', 'SPECTREKIT-SHELL-V', 'spectrekit-shell-V',
      'spectrekit shell-v', 'spectrekit_shell-v', 'spectrekit.shell-v',
      'spectrekit/shell-v', '../spectrekit-shell-v', 'spectrekit-shell-v/',
      'spectrekit-shell-v\n', '\nspectrekit-shell-v', ' spectrekit-shell-v',
      'spectrekit-shell-v ', 'spectrekit-hm-shell-v\u0000', 'spectrekit-ü-v',
      '<script>-v', '*-v', '%2e-v',
    ];
    for (const j of junk) assert.equal(core.parseCachePrefix(j), DEFAULT, JSON.stringify(j));
  });

  it('P-17: for any string or value the result is a safe prefix, and equals the input exactly when the input is one', () => {
    const stems = fc.stringMatching(/^[a-z0-9-]{0,12}$/).map((s) => `${s}-v`);
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), stems, fc.anything()),
        (value) => {
          const got = core.parseCachePrefix(value);
          assert.equal(typeof got, 'string');
          assert.match(got, PREFIX_RE);
          const valid = typeof value === 'string' && PREFIX_RE.test(value);
          assert.equal(got === value, valid);
          if (!valid) assert.equal(got, DEFAULT);
        },
      ),
      { numRuns: 500 },
    );
  });
});

// ─── cacheName and prefixOfCacheName (AC-66) ─────────────────────────────────

describe('cacheName with a prefix (REQ-42, AC-66)', () => {
  it('one argument gives the name of before', () => {
    assert.equal(core.cacheName('9'), 'spectrekit-shell-v9');
    assert.equal(core.cacheName(9), 'spectrekit-shell-v9');
  });

  it('is prefix followed by version', () => {
    assert.equal(core.cacheName('9', HM), 'spectrekit-hm-shell-v9');
    assert.equal(core.cacheName('15', FV), 'spectrekit-fv-shell-v15');
    assert.equal(core.cacheName('1', LANDING), 'spectrekit-landing-v1');
  });

  it('an invalid or missing prefix gives the default name', () => {
    for (const bad of [undefined, null, '', 'x', 'UPPER-v', 7]) {
      assert.equal(core.cacheName('3', bad), 'spectrekit-shell-v3', String(bad));
    }
  });

  it('prefixOfCacheName gives back the prefix that cacheName used', () => {
    for (const p of [HM, FV, LANDING, DEFAULT]) {
      for (const v of ['1', '9', '15', '2026-12-03']) {
        assert.equal(core.prefixOfCacheName(core.cacheName(v, p), v), p, `${p}${v}`);
      }
    }
    assert.equal(core.prefixOfCacheName('unrelated', '9'), DEFAULT);
  });
});

// ─── staleCaches with the names of all workers (AC-67) ───────────────────────

const MIXED = [
  'spectrekit-hm-shell-v7', 'spectrekit-hm-shell-v8', 'spectrekit-hm-shell-v9',
  'spectrekit-fv-shell-v13', 'spectrekit-fv-shell-v14', 'spectrekit-fv-shell-v15',
  'spectrekit-landing-v1', 'spectrekit-landing-v2',
  'spectrekit-shell-v8', 'spectrekit-shell-v9', 'spectrekit-shell-v14', 'spectrekit-shell-v15',
  'transformers-cache', 'workbox-precache-v2',
];

describe('staleCaches with mixed names (REQ-42, AC-67)', () => {
  const workers = [
    ['Haunted Mirror', HM, 'spectrekit-hm-shell-v9'],
    ['Find by Voice', FV, 'spectrekit-fv-shell-v15'],
    ['landing page', LANDING, 'spectrekit-landing-v2'],
  ];

  for (const [label, prefix, current] of workers) {
    it(`${label}: returns only its own older versions`, () => {
      const stale = core.staleCaches(MIXED, current, prefix);
      const expected = MIXED.filter((n) => n.startsWith(prefix) && n !== current);
      assert.ok(expected.length > 0, 'the case is not empty');
      assert.deepEqual(stale, expected);
      assert.ok(!stale.includes(current));
      for (const n of stale) {
        assert.ok(n.startsWith(prefix), `${n} belongs to ${prefix}`);
      }
    });

    it(`${label}: never returns another worker's cache, a legacy name or a model cache`, () => {
      const stale = core.staleCaches(MIXED, current, prefix);
      for (const other of workers.filter((w) => w[1] !== prefix)) {
        assert.ok(!stale.some((n) => n.startsWith(other[1])), `none of ${other[0]}`);
      }
      assert.ok(!stale.some((n) => n.startsWith(DEFAULT)), 'no legacy name');
      assert.ok(!stale.includes('transformers-cache'));
      assert.ok(!stale.includes('workbox-precache-v2'));
    });
  }

  it('the default prefix still returns the legacy names and nothing of the three workers', () => {
    const stale = core.staleCaches(MIXED, 'spectrekit-shell-v15');
    assert.deepEqual(stale, ['spectrekit-shell-v8', 'spectrekit-shell-v9', 'spectrekit-shell-v14']);
  });

  it('an invalid prefix does not widen the match: it falls back to the default', () => {
    for (const bad of ['', '-v', 'v', 'UPPER-v', null, 7]) {
      const stale = core.staleCaches(MIXED, 'spectrekit-shell-v15', bad);
      assert.deepEqual(
        stale,
        ['spectrekit-shell-v8', 'spectrekit-shell-v9', 'spectrekit-shell-v14'],
        String(bad),
      );
    }
  });
});

// ─── handleActivate with a fake store (AC-68, P-18) ──────────────────────────

function nameStore(names) {
  const store = new Set(names);
  return {
    store,
    keys: async () => [...store],
    delete: async (name) => store.delete(name),
  };
}

describe('handleActivate with a prefix (REQ-42, AC-68)', () => {
  it('deletes exactly what staleCaches returns and leaves every other cache', async () => {
    for (const [prefix, current] of [
      [HM, 'spectrekit-hm-shell-v9'],
      [FV, 'spectrekit-fv-shell-v15'],
      [LANDING, 'spectrekit-landing-v2'],
    ]) {
      const caches = nameStore(MIXED);
      const expected = core.staleCaches(MIXED, current, prefix);
      const deleted = await core.handleActivate({ caches, currentName: current, prefix });
      assert.deepEqual(deleted, expected);
      assert.ok(expected.length > 0);
      assert.deepEqual([...caches.store].sort(), MIXED.filter((n) => !expected.includes(n)).sort());
      assert.ok(caches.store.has(current));
    }
  });

  it('without a prefix it behaves as before (legacy names only)', async () => {
    const caches = nameStore(MIXED);
    const deleted = await core.handleActivate({ caches, currentName: 'spectrekit-shell-v15' });
    assert.deepEqual(deleted, ['spectrekit-shell-v8', 'spectrekit-shell-v9', 'spectrekit-shell-v14']);
    assert.ok(caches.store.has('spectrekit-hm-shell-v8'), 'a prefixed cache is not touched');
  });

  it('P-18: the three workers run one after the other; each deletes only its own old names and never its current one', async () => {
    const family = fc.constantFrom(HM, FV, LANDING, DEFAULT, 'transformers-cache', 'other-');
    const nameArb = fc.tuple(family, fc.nat(30)).map(([p, v]) => `${p}${v}`);
    await fc.assert(
      fc.asyncProperty(
        fc.array(nameArb, { maxLength: 30 }),
        fc.nat(30), fc.nat(30), fc.nat(30),
        async (names, vh, vf, vl) => {
          const currents = { [HM]: `${HM}${vh}`, [FV]: `${FV}${vf}`, [LANDING]: `${LANDING}${vl}` };
          const caches = nameStore([...names, ...Object.values(currents)]);
          const before = new Set(caches.store);
          for (const prefix of [HM, FV, LANDING]) {
            const deleted = await core.handleActivate({
              caches, currentName: currents[prefix], prefix,
            });
            for (const n of deleted) {
              assert.ok(n.startsWith(prefix), `${n} deleted by ${prefix}`);
              assert.notEqual(n, currents[prefix]);
            }
          }
          for (const c of Object.values(currents)) assert.ok(caches.store.has(c), `${c} survives`);
          for (const n of before) {
            if ([HM, FV, LANDING].some((p) => n.startsWith(p))) continue;
            assert.ok(caches.store.has(n), `${n} (legacy, model or other) survives`);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── chooseCachedManifest (restore after a restart) ──────────────────────────

describe('chooseCachedManifest (REQ-42 item 5)', () => {
  const entry = (cacheName, manifest) => ({ cacheName, manifest });
  const legacy = entry('spectrekit-shell-v8', { version: '8', shellUrls: ['./'] });
  const own = entry(`${HM}9`, { version: '9', cachePrefix: HM, shellUrls: ['./'] });

  it('is null without candidates', () => {
    assert.equal(core.chooseCachedManifest([]), null);
  });

  it('takes the only consistent candidate, with or without a prefix', () => {
    assert.equal(core.chooseCachedManifest([legacy]), legacy.manifest);
    assert.equal(core.chooseCachedManifest([own]), own.manifest);
  });

  it('prefers a manifest with its own prefix over a legacy one, in either order', () => {
    assert.equal(core.chooseCachedManifest([legacy, own]), own.manifest);
    assert.equal(core.chooseCachedManifest([own, legacy]), own.manifest);
  });

  it('ignores a manifest that lies in a cache that is not named after it', () => {
    const wrongName = entry('transformers-cache', { version: '9', cachePrefix: HM, shellUrls: ['./'] });
    const wrongVersion = entry(`${HM}8`, { version: '9', cachePrefix: HM, shellUrls: ['./'] });
    assert.equal(core.chooseCachedManifest([wrongName, wrongVersion]), null);
    assert.equal(core.chooseCachedManifest([wrongName, legacy]), legacy.manifest);
  });

  it('a manifest with an invalid prefix counts as the default naming', () => {
    const bad = entry('spectrekit-shell-v5', { version: '5', cachePrefix: 'BAD', shellUrls: ['./'] });
    assert.equal(core.chooseCachedManifest([bad]), bad.manifest);
    assert.equal(core.chooseCachedManifest([bad, own]), own.manifest);
  });
});

// ─── The worker, one fake site, one cache store ──────────────────────────────

const ORIGIN = 'http://localhost:8080';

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

/**
 * A site with several manifests. A file's body is "v<version>:<url>", with the
 * version of the manifest whose folder is the longest match.
 */
function makeSite() {
  const site = {
    online: true,
    manifests: new Map(),
    requests: [],
    set(manifestUrl, manifest) { site.manifests.set(manifestUrl, manifest); },
    async fetch(input, init = {}) {
      const url = typeof input === 'string' ? input : input.url;
      site.requests.push({ url, init });
      if (!site.online) throw new TypeError('Failed to fetch (offline)');
      if (site.manifests.has(url)) return new Response(JSON.stringify(site.manifests.get(url)));
      const owner = [...site.manifests.keys()]
        .filter((m) => url.startsWith(m.slice(0, -'shell-manifest.json'.length)))
        .sort((a, b) => b.length - a.length)[0];
      const version = owner ? site.manifests.get(owner).version : '?';
      return new Response(`v${version}:${url}`);
    },
    precaches: () => site.requests.filter((r) => r.init?.cache === 'reload'),
  };
  return site;
}

const WORKERS = {
  hm: {
    folder: `${ORIGIN}/apps/haunted-mirror`,
    prefix: HM,
    entries: ['./', './index.html', './main.js', './shell-manifest.json'],
  },
  fv: {
    folder: `${ORIGIN}/apps/find-by-voice`,
    prefix: FV,
    entries: ['./', './index.html', './main.js', './shell-manifest.json'],
  },
  landing: {
    folder: ORIGIN,
    prefix: LANDING,
    entries: ['./', './index.html'],
  },
};

const manifestUrlOf = (w) => `${w.folder}/shell-manifest.json`;
const pageOf = (w) => `${w.folder}/`;
const indexOf = (w) => `${w.folder}/index.html`;
const mainOf = (w) => `${w.folder}/main.js`;

let instanceCounter = 0;

/** Evaluate kit/offline/sw.js once as the worker at `<folder>/sw.js`. */
async function startWorker({ caches, site, worker }) {
  const listeners = {};
  const fake = {
    location: { href: `${worker.folder}/sw.js?v=1` },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fetch: (input, init) => site.fetch(input, init),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
  };
  const point = () => { globalThis.self = fake; globalThis.caches = caches; };
  point();
  instanceCounter += 1;
  await import(new URL(`../kit/offline/sw.js?prefix-test=${instanceCounter}`, import.meta.url).href);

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
  const get = (url) => dispatch(url, 'cors');
  const navigate = (url) => dispatch(url, 'navigate');
  const text = async (response) => ({ text: await response.text(), marked: response.headers.get(FROM_CACHE) });

  return {
    install: () => run('install'),
    activate: () => run('activate'),
    navigate,
    get,
    /** One page load of this worker's page: navigation, index.html, main.js (if listed). */
    async load() {
      const urls = [pageOf(worker), indexOf(worker)];
      if (worker.entries.includes('./main.js')) urls.push(mainOf(worker));
      const answers = [await navigate(urls[0])];
      for (const u of urls.slice(1)) answers.push(await get(u));
      return Promise.all(answers.map(text));
    },
  };
}

/** Manifest of a worker. Options: withPrefix (default true), cachePrefix (any value, also null). */
const manifestOf = (w, version, options = {}) => ({
  version: String(version),
  ...(options.withPrefix === false
    ? {}
    : { cachePrefix: 'cachePrefix' in options ? options.cachePrefix : w.prefix }),
  shellUrls: w.entries,
});

const keep = {};
before(() => { for (const k of ['self', 'caches', 'fetch']) keep[k] = globalThis[k]; });
after(() => {
  for (const k of ['self', 'caches', 'fetch']) {
    if (keep[k] === undefined) delete globalThis[k];
    else globalThis[k] = keep[k];
  }
});

describe('worker: cache prefix of the manifest (REQ-42, AC-69)', () => {
  it('installs into <prefix><version> and into no other name', async () => {
    const caches = makeCaches();
    const site = makeSite();
    const w = WORKERS.hm;
    site.set(manifestUrlOf(w), manifestOf(w, 9));
    const worker = await startWorker({ caches, site, worker: w });
    await worker.install();
    await worker.activate();

    assert.deepEqual(await caches.keys(), ['spectrekit-hm-shell-v9']);
    assert.deepEqual(
      [...caches.store.get('spectrekit-hm-shell-v9').keys()].sort(),
      [pageOf(w), indexOf(w), mainOf(w), manifestUrlOf(w)].sort(),
    );
    const [nav, index, main] = await worker.load();
    for (const a of [nav, index, main]) assert.equal(a.marked, '1');
    assert.equal(main.text, `v9:${mainOf(w)}`);
  });

  it('a manifest without cachePrefix still gives spectrekit-shell-v<version>', async () => {
    const caches = makeCaches();
    const site = makeSite();
    const w = WORKERS.hm;
    site.set(manifestUrlOf(w), manifestOf(w, 8, { withPrefix: false }));
    const worker = await startWorker({ caches, site, worker: w });
    await worker.install();
    await worker.activate();
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);
  });

  it('an invalid cachePrefix in the manifest is ignored and the default is used', async () => {
    for (const bad of ['Bad Prefix', '', 'x', 7, null, '../shell-v']) {
      const caches = makeCaches();
      await (await caches.open('transformers-cache')).put(`${ORIGIN}/m.bin`, new Response('m'));
      const site = makeSite();
      const w = WORKERS.hm;
      site.set(manifestUrlOf(w), manifestOf(w, 8, { cachePrefix: bad }));
      const worker = await startWorker({ caches, site, worker: w });
      await worker.install();
      await worker.activate();
      assert.deepEqual((await caches.keys()).sort(), ['spectrekit-shell-v8', 'transformers-cache'], String(bad));
    }
  });

  it('F15: the three workers in one profile do not delete each other (any install order)', async () => {
    for (const order of [['hm', 'fv', 'landing'], ['landing', 'fv', 'hm'], ['fv', 'hm', 'landing']]) {
      const caches = makeCaches();
      const site = makeSite();
      site.set(manifestUrlOf(WORKERS.hm), manifestOf(WORKERS.hm, 9));
      site.set(manifestUrlOf(WORKERS.fv), manifestOf(WORKERS.fv, 15));
      site.set(manifestUrlOf(WORKERS.landing), manifestOf(WORKERS.landing, 1));
      const started = {};
      for (const key of order) {
        started[key] = await startWorker({ caches, site, worker: WORKERS[key] });
        await started[key].install();
        await started[key].activate();
      }
      assert.deepEqual(
        (await caches.keys()).sort(),
        ['spectrekit-fv-shell-v15', 'spectrekit-hm-shell-v9', 'spectrekit-landing-v1'],
        order.join(','),
      );
      // Every page still loads with the network off.
      site.online = false;
      for (const key of order) {
        const answers = await started[key].load();
        assert.ok(answers.every((a) => a.marked === '1'), `${key} offline: ${JSON.stringify(answers)}`);
      }
    }
  });

  it('an update of one worker (9 to 10) deletes only its own older cache; others and legacy caches stay', async () => {
    const caches = makeCaches();
    const site = makeSite();
    const hm = WORKERS.hm;
    for (const name of ['spectrekit-fv-shell-v15', 'spectrekit-landing-v1', 'spectrekit-shell-v8', 'transformers-cache']) {
      await (await caches.open(name)).put(`${ORIGIN}/seed`, new Response(name));
    }
    site.set(manifestUrlOf(hm), manifestOf(hm, 9));
    const worker = await startWorker({ caches, site, worker: hm });
    await worker.install();
    await worker.activate();
    assert.ok((await caches.keys()).includes('spectrekit-hm-shell-v9'));

    site.set(manifestUrlOf(hm), manifestOf(hm, 10));
    const answers = await worker.load();
    assert.ok(answers.every((a) => a.text.startsWith('v10:')), JSON.stringify(answers));
    assert.deepEqual(
      (await caches.keys()).sort(),
      [
        'spectrekit-fv-shell-v15', 'spectrekit-hm-shell-v10', 'spectrekit-landing-v1',
        'spectrekit-shell-v8', 'transformers-cache',
      ],
    );
    assert.equal(caches.store.get('spectrekit-shell-v8').get(`${ORIGIN}/seed`), 'spectrekit-shell-v8');
    assert.equal(caches.store.get('spectrekit-fv-shell-v15').get(`${ORIGIN}/seed`), 'spectrekit-fv-shell-v15');
  });

  it('after the update the worker serves version 10 and a second load needs no precache', async () => {
    const caches = makeCaches();
    const site = makeSite();
    const hm = WORKERS.hm;
    site.set(manifestUrlOf(hm), manifestOf(hm, 9));
    const worker = await startWorker({ caches, site, worker: hm });
    await worker.install();
    await worker.activate();
    site.set(manifestUrlOf(hm), manifestOf(hm, 10));
    await worker.load();
    site.requests.length = 0;
    const again = await worker.load();
    assert.ok(again.every((a) => a.text.startsWith('v10:') && a.marked === '1'));
    assert.equal(site.precaches().length, 0);
  });
});

describe('worker: restart with an old-naming cache present (REQ-42 item 5, AC-70)', () => {
  async function seeded() {
    const caches = makeCaches();
    const site = makeSite();
    const hm = WORKERS.hm;
    // The cache of the former naming comes first in creation order.
    const legacy = await caches.open('spectrekit-shell-v8');
    await legacy.put(pageOf(hm), new Response(`v8:${pageOf(hm)}`));
    await legacy.put(indexOf(hm), new Response(`v8:${indexOf(hm)}`));
    await legacy.put(mainOf(hm), new Response(`v8:${mainOf(hm)}`));
    await legacy.put(
      manifestUrlOf(hm),
      new Response(JSON.stringify({ version: '8', shellUrls: hm.entries })),
    );
    site.set(manifestUrlOf(hm), manifestOf(hm, 9));
    const first = await startWorker({ caches, site, worker: hm });
    await first.install();
    await first.activate();
    return { caches, site, hm };
  }

  it('install and activate leave the old-naming cache alone', async () => {
    const { caches } = await seeded();
    assert.deepEqual((await caches.keys()).sort(), ['spectrekit-hm-shell-v9', 'spectrekit-shell-v8']);
  });

  it('a restarted worker serves the prefixed cache offline, not the old one', async () => {
    const { caches, site, hm } = await seeded();
    const restarted = await startWorker({ caches, site, worker: hm });
    site.online = false;
    const answers = await restarted.load();
    assert.ok(answers.every((a) => a.text.startsWith('v9:') && a.marked === '1'), JSON.stringify(answers));
    assert.ok((await caches.keys()).includes('spectrekit-shell-v8'), 'old-naming cache not deleted');
  });

  it('a restarted worker online with equal versions does not precache again', async () => {
    const { caches, site, hm } = await seeded();
    const restarted = await startWorker({ caches, site, worker: hm });
    site.requests.length = 0;
    const answers = await restarted.load();
    assert.ok(answers.every((a) => a.text.startsWith('v9:')));
    assert.equal(site.precaches().length, 0, 'no shell file was fetched again');
    assert.deepEqual((await caches.keys()).sort(), ['spectrekit-hm-shell-v9', 'spectrekit-shell-v8']);
  });

  it('a restarted worker with only an old-naming cache (no new worker yet) serves it', async () => {
    const caches = makeCaches();
    const site = makeSite();
    const hm = WORKERS.hm;
    const legacy = await caches.open('spectrekit-shell-v8');
    await legacy.put(pageOf(hm), new Response(`v8:${pageOf(hm)}`));
    await legacy.put(
      manifestUrlOf(hm),
      new Response(JSON.stringify({ version: '8', shellUrls: hm.entries })),
    );
    site.online = false;
    const restarted = await startWorker({ caches, site, worker: hm });
    const answer = await restarted.navigate(pageOf(hm));
    assert.equal(await answer.text(), `v8:${pageOf(hm)}`);
  });
});

// ─── The three manifests (AC-71) ─────────────────────────────────────────────

describe('manifests carry the three prefixes (REQ-42, AC-71)', () => {
  const read = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));
  const manifests = {
    landing: read('shell-manifest.json'),
    hm: read('apps/haunted-mirror/shell-manifest.json'),
    fv: read('apps/find-by-voice/shell-manifest.json'),
  };

  it('each has its own valid cachePrefix', () => {
    assert.equal(manifests.landing.cachePrefix, LANDING);
    assert.equal(manifests.hm.cachePrefix, HM);
    assert.equal(manifests.fv.cachePrefix, FV);
    for (const m of Object.values(manifests)) {
      assert.match(m.cachePrefix, PREFIX_RE);
      assert.equal(core.parseCachePrefix(m.cachePrefix), m.cachePrefix, 'a valid prefix is used as written');
    }
  });

  it('no prefix is the start of another, and none is the default', () => {
    const prefixes = Object.values(manifests).map((m) => m.cachePrefix);
    assert.equal(new Set(prefixes).size, 3);
    for (const a of prefixes) {
      assert.notEqual(a, DEFAULT);
      for (const b of prefixes) {
        if (a !== b) assert.ok(!b.startsWith(a), `${b} starts with ${a}`);
      }
      assert.ok(!DEFAULT.startsWith(a) && !a.startsWith(DEFAULT), `${a} and the default are separate`);
    }
  });

  it('the app versions are raised by one and the landing version is "1"', () => {
    assert.equal(manifests.landing.version, '1');
    assert.ok(Number(manifests.hm.version) >= 9, `Haunted Mirror ${manifests.hm.version}`);
    assert.ok(Number(manifests.fv.version) >= 15, `Find by Voice ${manifests.fv.version}`);
  });

  it('the shell lists of the apps are unchanged in kind: still relative entries, no URL', () => {
    for (const key of ['hm', 'fv']) {
      for (const entry of manifests[key].shellUrls) {
        assert.ok(entry.startsWith('./') || entry.startsWith('../'), entry);
        assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(entry), entry);
      }
    }
  });
});

describe('sources (REQ-42)', () => {
  const stripComments = (src) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('kit/offline has no URL in code (comments are not checked)', () => {
    for (const file of ['sw.js', 'sw-core.js', 'register.js']) {
      const code = stripComments(readFileSync(path.join(ROOT, 'kit/offline', file), 'utf8'));
      assert.doesNotMatch(code, /https?:\/\//, `${file} has no http(s) URL`);
    }
  });

  it('no manifest has an http(s) URL', () => {
    for (const p of ['shell-manifest.json', 'apps/haunted-mirror/shell-manifest.json', 'apps/find-by-voice/shell-manifest.json']) {
      assert.doesNotMatch(readFileSync(path.join(ROOT, p), 'utf8'), /https?:/i, p);
    }
  });
});

// ─── F15 regression with the REAL manifests of the repository ────────────────

describe('F15 regression: the real manifests in one shared cache store (REQ-42)', () => {
  const readManifest = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));
  const real = {
    hm: readManifest('apps/haunted-mirror/shell-manifest.json'),
    fv: readManifest('apps/find-by-voice/shell-manifest.json'),
    landing: readManifest('shell-manifest.json'),
  };

  const permutations = (items) => (items.length <= 1
    ? [items]
    : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)])
      .map((rest) => [item, ...rest])));

  /** The cache a worker with this manifest installs into. */
  const nameOf = (m) => `${core.parseCachePrefix(m.cachePrefix)}${m.version}`;

  /**
   * Install and activate the given workers one after another in ONE cache
   * store. `manifests` maps a key of WORKERS to the manifest the site serves.
   */
  async function visit(order, manifests) {
    const caches = makeCaches();
    const site = makeSite();
    for (const key of order) site.set(manifestUrlOf(WORKERS[key]), manifests[key]);
    for (const key of order) {
      const worker = await startWorker({ caches, site, worker: WORKERS[key] });
      await worker.install();
      await worker.activate();
    }
    return caches;
  }

  it('the case is real: three manifests, three different names', () => {
    const names = Object.values(real).map(nameOf);
    assert.equal(new Set(names).size, 3);
    for (const m of Object.values(real)) {
      assert.equal(core.parseCachePrefix(m.cachePrefix), m.cachePrefix, 'the prefix of the file is valid');
    }
  });

  const orders = permutations(['hm', 'fv', 'landing']);

  it('there are six orders', () => {
    assert.equal(orders.length, 6);
    assert.equal(new Set(orders.map((o) => o.join())).size, 6);
  });

  for (const order of orders) {
    it(`with prefixes, order ${order.join(' > ')}: all three current caches exist afterwards`, async () => {
      const caches = await visit(order, real);
      const expected = Object.values(real).map(nameOf).sort();
      assert.deepEqual((await caches.keys()).sort(), expected);
      for (const key of order) {
        const manifestUrl = manifestUrlOf(WORKERS[key]);
        assert.ok(
          caches.store.get(nameOf(real[key])).has(manifestUrl),
          `${nameOf(real[key])} holds its manifest`,
        );
      }
    });
  }

  // The same scenario with the naming from before the change (no cachePrefix,
  // Haunted Mirror 8, Find by Voice 14). It documents the bug: the worker that
  // is activated second deletes the shell cache of the app visited first.
  const legacy = {
    hm: { version: '8', shellUrls: real.hm.shellUrls },
    fv: { version: '14', shellUrls: real.fv.shellUrls },
  };

  it('old naming, Haunted Mirror then Find by Voice: the second activation deletes the first app\'s cache', async () => {
    const caches = await visit(['hm', 'fv'], legacy);
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v14']);
    assert.ok(!(await caches.keys()).includes('spectrekit-shell-v8'), 'Haunted Mirror lost its shell');
  });

  it('old naming, Find by Voice then Haunted Mirror: the same, the other way round', async () => {
    const caches = await visit(['fv', 'hm'], legacy);
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v8']);
    assert.ok(!(await caches.keys()).includes('spectrekit-shell-v14'), 'Find by Voice lost its shell');
  });

  it('old naming: before the second activation both caches exist, so the loss comes from activate', async () => {
    const caches = makeCaches();
    const site = makeSite();
    for (const key of ['hm', 'fv']) site.set(manifestUrlOf(WORKERS[key]), legacy[key]);
    const first = await startWorker({ caches, site, worker: WORKERS.hm });
    await first.install();
    await first.activate();
    const second = await startWorker({ caches, site, worker: WORKERS.fv });
    await second.install();
    assert.deepEqual((await caches.keys()).sort(), ['spectrekit-shell-v14', 'spectrekit-shell-v8']);
    await second.activate();
    assert.deepEqual(await caches.keys(), ['spectrekit-shell-v14']);
  });
});
