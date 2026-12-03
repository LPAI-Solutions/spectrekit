/**
 * tests/landing-offline.test.js: the landing page works offline (browser
 * finding F13).
 *
 * REQ-LP-22 – REQ-LP-26, AC-LP-23 – AC-LP-28 (landing-page, Version 4). The
 * team step AC-LP-29 needs a real Chrome profile and is not tested here.
 *
 * The inline script is run in a vm context with a fake window and document, as
 * tests/pages-workflow.test.js does for the look. The root worker is the kit
 * worker (kit/offline/sw.js) evaluated with a fake worker global whose
 * location is the root sw.js, a fake CacheStorage and a fake site.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const flush = () => new Promise((resolve) => setImmediate(resolve));

const FROM_CACHE = 'x-spectrekit-from-cache';
const ORIGIN = 'http://localhost:8080';

// ─── Root worker file and manifest (AC-LP-23, AC-LP-24) ──────────────────────

describe('root sw.js (REQ-LP-22, AC-LP-23)', () => {
  it('exists and is only an import of the kit worker', () => {
    assert.ok(existsSync(path.join(ROOT, 'sw.js')), 'sw.js in the repository root');
    const src = read('sw.js');
    const code = stripComments(src);
    const imports = [...code.matchAll(/^\s*import\s+['"]([^'"]+)['"];?\s*$/gm)].map((m) => m[1]);
    assert.deepEqual(imports, ['./kit/offline/sw.js']);
    assert.equal(code.replace(/^\s*import\s+['"][^'"]+['"];?\s*$/m, '').trim(), '', 'no logic in sw.js');
    assert.ok(existsSync(path.resolve(ROOT, imports[0])), 'the imported kit file exists');
  });

  it('has no http(s) URL, also not in comments', () => {
    assert.doesNotMatch(read('sw.js'), /https?:/i);
  });
});

describe('root shell-manifest.json (REQ-LP-22, AC-LP-24)', () => {
  const manifest = () => JSON.parse(read('shell-manifest.json'));

  it('has version "1", the landing prefix, and exactly "./" and "./index.html"', () => {
    const m = manifest();
    assert.equal(m.version, '1');
    assert.equal(m.cachePrefix, 'spectrekit-landing-v');
    assert.deepEqual(m.shellUrls, ['./', './index.html']);
    assert.deepEqual(Object.keys(m).sort(), ['cachePrefix', 'shellUrls', 'version']);
  });

  it('lists files that exist and contains no URL', () => {
    for (const entry of manifest().shellUrls) {
      assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(entry), entry);
      assert.ok(existsSync(path.join(ROOT, entry === './' ? 'index.html' : entry)), entry);
    }
    assert.doesNotMatch(read('shell-manifest.json'), /https?:/i);
  });
});

// ─── Registration in the one inline script (AC-LP-25, AC-LP-26) ──────────────

describe('index.html: the one inline script registers the worker (REQ-LP-23, AC-LP-25, AC-LP-26)', () => {
  const html = read('index.html');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

  /**
   * Run the page script against a fake document, storage and navigator.
   * `navigator`: 'absent' (window has none), or an object / getter spec.
   * Returns the log of events in order and the radios and listeners.
   */
  function run({ stored, navigator = 'absent' }) {
    const log = [];
    const attrs = {};
    const listeners = [];
    const radios = ['a', 'b'].map((value) => ({
      value,
      checked: value === 'a',
      addEventListener(type, fn) { listeners.push({ type, fn, radio: this }); },
    }));
    const document = {
      body: {
        setAttribute: (k, v) => { attrs[k] = v; log.push(`${k}:${v}`); },
        getAttribute: (k) => attrs[k],
      },
      querySelectorAll: () => radios,
    };
    const data = new Map(stored === undefined ? [] : [['spectrekit-look', stored]]);
    const window = {
      localStorage: {
        getItem: (k) => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => { data.set(k, String(v)); },
      },
    };
    if (navigator === 'getter-throws') {
      Object.defineProperty(window, 'navigator', { get() { throw new Error('denied'); } });
    } else if (navigator !== 'absent') {
      window.navigator = navigator;
    }
    vm.runInNewContext(script, { window, document });
    return { log, attrs, radios, listeners, data };
  }

  const recorder = (behaviour) => {
    const calls = [];
    return {
      calls,
      serviceWorker: {
        register: (...args) => { calls.push(args); return behaviour(args); },
      },
    };
  };

  const choose = (page, value) => {
    const r = page.radios.find((x) => x.value === value);
    for (const x of page.radios) x.checked = x === r;
    for (const l of page.listeners) if (l.radio === r) l.fn({ target: r });
  };

  it('AC-LP-25: the page has exactly one script, inline, without src', () => {
    assert.equal((html.match(/<script\b/gi) ?? []).length, 1);
    assert.ok(!/<script[^>]*\ssrc=/i.test(html));
  });

  it('AC-LP-25: registers "sw.js" once as a module worker, after the look is applied', () => {
    for (const stored of [undefined, 'b']) {
      const nav = recorder(async () => ({ scope: 'x' }));
      const page = run({ stored, navigator: nav });
      assert.equal(nav.calls.length, 1, 'register called once');
      // The arguments were made inside the vm context (another realm), so
      // their Array and Object prototypes are not the ones of this file and a
      // strict deepEqual fails on identity. Compare realm-independently.
      const [url, options, ...extra] = nav.calls[0];
      assert.equal(extra.length, 0, 'exactly two arguments');
      assert.equal(url, 'sw.js');
      assert.equal(typeof options, 'object');
      assert.deepEqual(Object.keys(options), ['type']);
      assert.equal(options.type, 'module');
      assert.equal(JSON.stringify(nav.calls[0]), JSON.stringify(['sw.js', { type: 'module' }]));
    }
    // The order: the look was set before the registration.
    const order = [];
    const nav = { serviceWorker: { register: () => { order.push('register'); return Promise.resolve({}); } } };
    const attrs = [];
    const document = {
      body: { setAttribute: (k, v) => { attrs.push(v); order.push(`look:${v}`); } },
      querySelectorAll: () => [],
    };
    vm.runInNewContext(script, {
      window: { navigator: nav, localStorage: { getItem: () => 'b', setItem() {} } },
      document,
    });
    assert.deepEqual(order, ['look:b', 'register']);
  });

  it('AC-LP-25: the registration URL is relative: no scheme, no leading slash, no //', () => {
    const nav = recorder(async () => ({}));
    run({ navigator: nav });
    const url = nav.calls[0][0];
    assert.equal(typeof url, 'string');
    assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(url));
    assert.ok(!url.startsWith('/'));
    assert.ok(!url.includes('//'));
  });

  it('AC-LP-26: no navigator, no serviceWorker, a throwing getter: no throw, the look is applied', async () => {
    const cases = [
      ['no navigator', 'absent'],
      ['navigator without serviceWorker', {}],
      ['null navigator', null],
      ['navigator getter throws', 'getter-throws'],
      ['serviceWorker getter throws', Object.defineProperty({}, 'serviceWorker', { get() { throw new Error('denied'); } })],
    ];
    for (const [label, navigator] of cases) {
      for (const [stored, look] of [[undefined, 'a'], ['b', 'b']]) {
        let page;
        assert.doesNotThrow(() => { page = run({ stored, navigator }); }, label);
        await flush();
        assert.equal(page.attrs['data-look'], look, `${label}, stored ${stored}`);
        assert.deepEqual(page.radios.map((r) => r.checked), look === 'b' ? [false, true] : [true, false]);
      }
    }
  });

  it('AC-LP-26: a register that throws, rejects, returns nothing or returns junk: no throw, look applied, no unhandled rejection', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const behaviours = {
        throws: () => { throw new Error('SecurityError'); },
        rejects: () => Promise.reject(new Error('rejected')),
        nothing: () => undefined,
        junk: () => 42,
        'thenable without catch': () => ({ then() {} }),
      };
      for (const [label, behaviour] of Object.entries(behaviours)) {
        const nav = recorder(behaviour);
        let page;
        assert.doesNotThrow(() => { page = run({ stored: 'b', navigator: nav }); }, label);
        await flush();
        assert.equal(nav.calls.length, 1, label);
        assert.equal(page.attrs['data-look'], 'b', label);
      }
      await flush();
      assert.deepEqual(unhandled, [], 'every rejection is handled');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('AC-LP-26: after a failed registration the look switch still works and stores only the look', () => {
    for (const behaviour of [
      () => { throw new Error('sync'); },
      () => Promise.reject(new Error('async')),
    ]) {
      const page = run({ navigator: recorder(behaviour) });
      assert.equal(page.listeners.length, 2, 'both radios are wired');
      choose(page, 'b');
      assert.equal(page.attrs['data-look'], 'b');
      assert.deepEqual([...page.data.entries()], [['spectrekit-look', 'b']]);
      choose(page, 'a');
      assert.equal(page.attrs['data-look'], 'a');
      assert.deepEqual([...page.data.entries()], [['spectrekit-look', 'a']]);
    }
  });

  it('REQ-LP-23: the script still has no fetch, no caches, no URL, no // and no other storage', () => {
    assert.ok(!/fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|import\s*\(|document\.cookie|sessionStorage|indexedDB|caches/.test(script));
    assert.ok(!/https?:|\/\//.test(script));
    assert.match(script, /serviceWorker\.register\(\s*'sw\.js'\s*,\s*\{\s*type:\s*'module'\s*\}\s*\)/);
    const keys = [...script.matchAll(/(?:get|set)Item\(([^,)]*)/g)].map((m) => m[1].trim());
    for (const k of keys) assert.equal(k, 'KEY');
  });

  it('REQ-LP-26: the page makes no other change (still no external reference, same ids)', () => {
    for (const id of ['safety-text', 'privacy-text', 'download-note', 'source-link', 'offline-note']) {
      assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
    }
    assert.ok(!/https?:/i.test(html));
  });
});

// ─── The root worker: routing (AC-LP-27) ─────────────────────────────────────

describe('root worker with the root manifest (REQ-LP-24, AC-LP-27)', () => {
  const SW_URL = `${ORIGIN}/sw.js`;
  const MANIFEST_URL = `${ORIGIN}/shell-manifest.json`;
  const OWN = [`${ORIGIN}/`, `${ORIGIN}/index.html`, MANIFEST_URL];
  const THIRD = ['https://huggingface.co/onnx-community/dfine_s_coco-ONNX/resolve/main/onnx/model.onnx'];
  const OTHERS = [
    `${ORIGIN}/apps/haunted-mirror/`,
    `${ORIGIN}/apps/haunted-mirror/index.html`,
    `${ORIGIN}/apps/find-by-voice/main.js`,
    `${ORIGIN}/kit/boot.js`,
    `${ORIGIN}/vendor/transformers.js/transformers.module.js`,
    `${ORIGIN}/onnx-wasm/ort-wasm-simd-threaded.wasm`,
    `${ORIGIN}/unknown.js`,
    `${ORIGIN}/?diag=1`,
    ...THIRD,
  ];

  const keep = {};
  before(() => { for (const k of ['self', 'caches']) keep[k] = globalThis[k]; });
  after(() => {
    for (const k of ['self', 'caches']) {
      if (keep[k] === undefined) delete globalThis[k];
      else globalThis[k] = keep[k];
    }
  });

  function makeCaches() {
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

  const snapshot = (caches) =>
    JSON.stringify([...caches.store].map(([n, e]) => [n, [...e]]));

  let counter = 0;
  async function start() {
    const caches = makeCaches();
    const site = {
      online: true,
      requests: [],
      async fetch(input, init) {
        const url = typeof input === 'string' ? input : input.url;
        site.requests.push({ url, init });
        if (!site.online) throw new TypeError('Failed to fetch (offline)');
        if (url === MANIFEST_URL) return new Response(read('shell-manifest.json'));
        return new Response(`site:${url}`);
      },
    };
    const listeners = {};
    const fake = {
      location: { href: SW_URL },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      fetch: (input, init) => site.fetch(input, init),
      skipWaiting: () => {},
      clients: { claim: async () => {} },
    };
    const point = () => { globalThis.self = fake; globalThis.caches = caches; };
    point();
    counter += 1;
    await import(new URL(`../kit/offline/sw.js?landing-test=${counter}`, import.meta.url).href);
    const run = async (type) => {
      point();
      let pending;
      listeners[type]({ waitUntil: (p) => { pending = p; } });
      await pending;
    };
    const dispatch = async (url, mode = 'cors') => {
      point();
      let answer;
      listeners.fetch({ request: { method: 'GET', url, mode }, respondWith: (p) => { answer = p; } });
      const response = await answer;
      return { text: await response.text(), marked: response.headers.get(FROM_CACHE) };
    };
    await run('install');
    await run('activate');
    site.requests.length = 0;
    return { caches, site, dispatch };
  }

  it('install creates spectrekit-landing-v1 with exactly ./, ./index.html and the manifest', async () => {
    const { caches } = await start();
    assert.deepEqual(await caches.keys(), ['spectrekit-landing-v1']);
    assert.deepEqual([...caches.store.get('spectrekit-landing-v1').keys()].sort(), [...OWN].sort());
  });

  it('answers its three URLs from the cache, marked, without a request', async () => {
    const { site, dispatch } = await start();
    for (const url of OWN) {
      const answer = await dispatch(url);
      assert.equal(answer.marked, '1', url);
      assert.equal(answer.text, url === MANIFEST_URL ? read('shell-manifest.json') : `site:${url}`, url);
    }
    assert.equal(site.requests.length, 0, 'no request for a cached file');
  });

  it('passes every other request through to the site, unmarked, and stores nothing', async () => {
    const { caches, site, dispatch } = await start();
    const before = snapshot(caches);
    for (const url of OTHERS) {
      const answer = await dispatch(url);
      assert.equal(answer.text, `site:${url}`, url);
      assert.equal(answer.marked, null, `${url} is not marked as a cache answer`);
      assert.ok(site.requests.some((r) => r.url === url), `${url} reached the site`);
    }
    assert.equal(snapshot(caches), before, 'the cache did not change');
    assert.deepEqual(await caches.keys(), ['spectrekit-landing-v1']);
  });

  it('a navigation into an app page passes through and is not stored either', async () => {
    const { caches, site, dispatch } = await start();
    const before = snapshot(caches);
    const answer = await dispatch(`${ORIGIN}/apps/find-by-voice/`, 'navigate');
    assert.equal(answer.text, `site:${ORIGIN}/apps/find-by-voice/`);
    assert.equal(answer.marked, null);
    assert.ok(site.requests.some((r) => r.url === `${ORIGIN}/apps/find-by-voice/`));
    assert.equal(snapshot(caches), before);
  });

  it('offline, its three URLs are still answered; the others fail as the network does', async () => {
    const { site, dispatch } = await start();
    site.online = false;
    for (const url of OWN) {
      const answer = await dispatch(url, url === `${ORIGIN}/` ? 'navigate' : 'cors');
      assert.equal(answer.marked, '1', url);
    }
    await assert.rejects(() => dispatch(`${ORIGIN}/apps/haunted-mirror/`), /offline/);
  });

  it('never deletes a cache with another prefix (the apps, the legacy naming, the model cache)', async () => {
    const caches = makeCaches();
    for (const name of [
      'spectrekit-hm-shell-v9', 'spectrekit-fv-shell-v15', 'spectrekit-shell-v8', 'transformers-cache',
      'spectrekit-landing-v0',
    ]) {
      await (await caches.open(name)).put(`${ORIGIN}/seed`, new Response(name));
    }
    const site = {
      async fetch(input) {
        const url = typeof input === 'string' ? input : input.url;
        return new Response(url === MANIFEST_URL ? read('shell-manifest.json') : `site:${url}`);
      },
    };
    const listeners = {};
    const fake = {
      location: { href: SW_URL },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      fetch: (input) => site.fetch(input),
      skipWaiting: () => {},
      clients: { claim: async () => {} },
    };
    globalThis.self = fake;
    globalThis.caches = caches;
    counter += 1;
    await import(new URL(`../kit/offline/sw.js?landing-test=${counter}`, import.meta.url).href);
    for (const type of ['install', 'activate']) {
      globalThis.self = fake;
      let pending;
      listeners[type]({ waitUntil: (p) => { pending = p; } });
      await pending;
    }
    assert.deepEqual(
      (await caches.keys()).sort(),
      [
        'spectrekit-fv-shell-v15', 'spectrekit-hm-shell-v9', 'spectrekit-landing-v1',
        'spectrekit-shell-v8', 'transformers-cache',
      ],
      'only its own older cache (spectrekit-landing-v0) is gone',
    );
  });
});

// ─── The Pages workflow (AC-LP-28) ───────────────────────────────────────────

describe('.github/workflows/pages.yml copies the worker and the manifest (REQ-LP-25, AC-LP-28)', () => {
  const yml = read('.github/workflows/pages.yml');
  const lines = yml.split('\n');
  const copies = lines.filter((l) => /^\s*cp\s/.test(l)).map((l) => l.trim());

  it('has a plain cp step for sw.js and one for shell-manifest.json, into _site', () => {
    assert.ok(copies.includes('cp sw.js _site/sw.js'), copies.join(' | '));
    assert.ok(copies.includes('cp shell-manifest.json _site/shell-manifest.json'), copies.join(' | '));
  });

  it('the copy list is exactly index.html, sw.js, shell-manifest.json, apps, kit, vendor, onnx-wasm', () => {
    const sources = copies.map((l) => l.split(/\s+/).filter((t) => !t.startsWith('-') && t !== 'cp'));
    assert.deepEqual(
      sources.map((s) => s[0]).sort(),
      ['apps', 'index.html', 'kit', 'onnx-wasm', 'shell-manifest.json', 'sw.js', 'vendor'],
    );
    for (const s of sources) assert.ok(s[1].startsWith('_site/'), s.join(' '));
  });

  it('copies them before the upload step', () => {
    const at = (re) => lines.findIndex((l) => re.test(l));
    const sw = at(/cp sw\.js _site\/sw\.js/);
    const manifest = at(/cp shell-manifest\.json _site\/shell-manifest\.json/);
    const upload = at(/uses:\s*actions\/upload-pages-artifact@/);
    assert.ok(sw >= 0 && manifest >= 0 && upload > sw && upload > manifest);
  });
});
