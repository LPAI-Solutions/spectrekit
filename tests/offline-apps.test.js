/**
 * tests/offline-apps.test.js — offline use of both apps (finding F10).
 *
 * Haunted Mirror: REQ-HM-41 – REQ-HM-43, AC-HM-46 – AC-HM-49.
 * Find by Voice:  REQ-FV-46 – REQ-FV-48, AC-FV-49 – AC-FV-52.
 *
 * Node only. What needs a real browser is a team step: after one online visit
 * and one Describe/Find, switch the network off, reload, expect the page, the
 * activated worker, a working cycle with the cached models and
 * "Since load: 0 requests" (AC-HM-50, AC-FV-53).
 *
 * vendor/ and onnx-wasm/ are made by `npm run vendor` and are not in the
 * repository, so the files in them are checked against the targets that
 * scripts/vendor.mjs really writes (copyVendor run on a fake node_modules).
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { copyVendor } from '../scripts/vendor.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const APPS = ['haunted-mirror', 'find-by-voice'];

// ─── Helpers ─────────────────────────────────────────────────────────────────

const read = (file) => readFileSync(file, 'utf8');

/** Source without block comments and whole-line // comments. */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/**
 * Specifiers of the static imports and `export ... from` of a module.
 * Dynamic import() calls are not static imports and are not listed.
 */
function staticImports(src) {
  const re = /^\s*(?:import|export)\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  const found = [];
  for (const m of stripComments(src).matchAll(re)) found.push(m[1]);
  return found;
}

/** Every file in the static import graph of `entry` (absolute paths, entry included). */
function importGraph(entry) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(existsSync(file), `imported file exists: ${file}`);
    for (const spec of staticImports(read(file))) {
      assert.ok(spec.startsWith('.'), `${path.relative(ROOT, file)}: "${spec}" is not relative (no bare or URL imports)`);
      queue.push(path.resolve(path.dirname(file), spec));
    }
  }
  return seen;
}

/** Repository-relative targets that `npm run vendor` writes (posix paths). */
async function vendorTargets() {
  const from = mkdtempSync(path.join(tmpdir(), 'spectrekit-offline-from-'));
  const to = mkdtempSync(path.join(tmpdir(), 'spectrekit-offline-to-'));
  try {
    const tf = path.join(from, 'node_modules/@huggingface/transformers');
    const ort = path.join(from, 'node_modules/onnxruntime-web/dist');
    mkdirSync(path.join(tf, 'dist'), { recursive: true });
    mkdirSync(ort, { recursive: true });
    writeFileSync(path.join(tf, 'dist/transformers.min.js'), 'x');
    writeFileSync(path.join(tf, 'LICENSE'), 'x');
    for (const name of [
      'ort-wasm-simd-threaded.mjs',
      'ort-wasm-simd-threaded.wasm',
      'ort-wasm-simd-threaded.asyncify.mjs',
      'ort-wasm-simd-threaded.asyncify.wasm',
    ]) writeFileSync(path.join(ort, name), 'x');

    const copied = await copyVendor({ fromRoot: from, toRoot: to });
    return copied.map((c) => path.relative(to, c).split(path.sep).join('/'));
  } finally {
    rmSync(from, { recursive: true, force: true });
    rmSync(to, { recursive: true, force: true });
  }
}

const appDir = (app) => path.join(ROOT, 'apps', app);
const manifestOf = (app) => JSON.parse(read(path.join(appDir(app), 'shell-manifest.json')));

/** Manifest entries resolved against the worker's folder (absolute paths). */
const resolvedEntries = (app) =>
  manifestOf(app).shellUrls.map((entry) => path.resolve(appDir(app), entry));

/** Body of `function name(...) { ... }` up to the closing brace at column 0. */
function functionBody(src, name) {
  const start = src.search(new RegExp(`function ${name}\\b`));
  assert.ok(start >= 0, `function ${name} exists`);
  const end = src.indexOf('\n}\n', start);
  assert.ok(end > start, `function ${name} ends`);
  return src.slice(start, end);
}

/** href/src values of the <script> and <link> tags of a page, as written. */
function pageReferences(html) {
  return [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
}

/** An inline data: URI is not a file the page loads. Only data:, not http(s). */
const isDataUri = (ref) => /^data:/i.test(ref);

/**
 * Every reference that is not a data: URI must be relative (no other scheme)
 * and its file must be in `listed` (a Set of absolute paths).
 */
function assertPageRefsListed(refs, listed, baseDir) {
  for (const ref of refs) {
    if (isDataUri(ref)) continue;
    assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(ref), `${ref} is not a URL`);
    assert.ok(listed.has(path.resolve(baseDir, ref)), `index.html reference ${ref} is in the manifest`);
  }
}

let vendored;
before(async () => { vendored = await vendorTargets(); });

// ─── Manifests ───────────────────────────────────────────────────────────────

for (const app of APPS) {
  describe(`${app}: shell-manifest.json`, () => {
    it('has a version and a list of unique shellUrls, none of them a URL', () => {
      const m = manifestOf(app);
      assert.equal(typeof m.version, 'string');
      assert.ok(m.version.length > 0);
      assert.ok(Array.isArray(m.shellUrls) && m.shellUrls.length > 0);
      assert.equal(new Set(m.shellUrls).size, m.shellUrls.length, 'no duplicate entries');
      for (const entry of m.shellUrls) {
        assert.equal(typeof entry, 'string');
        assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(entry), `${entry} is relative, not a URL`);
        assert.ok(entry.startsWith('./') || entry.startsWith('../'), `${entry} starts with ./ or ../`);
      }
    });

    it('lists only files that exist (vendor files: as written by scripts/vendor.mjs)', () => {
      for (const file of resolvedEntries(app)) {
        const rel = path.relative(ROOT, file).split(path.sep).join('/');
        assert.ok(!rel.startsWith('..'), `${rel} is inside the repository`);
        if (rel.startsWith('vendor/') || rel.startsWith('onnx-wasm/')) {
          assert.ok(vendored.includes(rel), `${rel} is a target of npm run vendor`);
        } else {
          assert.ok(existsSync(file), `${rel} exists`);
        }
      }
    });

    it('covers the full static import graph of main.js', () => {
      const listed = new Set(resolvedEntries(app));
      const graph = importGraph(path.join(appDir(app), 'main.js'));
      const missing = [...graph].filter((f) => !listed.has(f)).map((f) => path.relative(ROOT, f));
      assert.deepEqual(missing, [], 'modules imported by main.js but not in the manifest');
    });

    it('covers the page: folder URL, index.html, styles.css and what index.html loads', () => {
      const listed = new Set(resolvedEntries(app));
      assert.ok(listed.has(appDir(app)), '"./" (navigation to the folder)');
      assert.ok(listed.has(path.join(appDir(app), 'index.html')));
      assert.ok(listed.has(path.join(appDir(app), 'styles.css')));
      assert.ok(listed.has(path.join(appDir(app), 'shell-manifest.json')), 'the manifest itself');

      const html = read(path.join(appDir(app), 'index.html'));
      const refs = pageReferences(html);
      assert.ok(refs.filter((r) => !isDataUri(r)).length >= 2, 'index.html loads a script and a stylesheet');
      assertPageRefsListed(refs, listed, appDir(app));
    });

    it('lists the self-hosted transformers.js and all four ONNX WASM files of npm run vendor', () => {
      const listed = new Set(resolvedEntries(app));
      const wanted = vendored.filter(
        (rel) => rel === 'vendor/transformers.js/transformers.module.js'
          || (rel.startsWith('onnx-wasm/') && /\.(mjs|wasm)$/.test(rel)),
      );
      assert.equal(wanted.length, 5, 'the vendor script writes the module and four WASM files');
      for (const rel of wanted) assert.ok(listed.has(path.join(ROOT, rel)), `${rel} in the manifest`);

      // The path main.js really imports must be one of them.
      const src = read(path.join(appDir(app), 'main.js'));
      const m = /const TRANSFORMERS_SRC = '([^']+)'/.exec(src);
      assert.ok(m, 'main.js names TRANSFORMERS_SRC');
      assert.ok(listed.has(path.resolve(appDir(app), m[1])), 'TRANSFORMERS_SRC is in the manifest');
      assert.ok(src.includes("new URL('../../onnx-wasm/'"), 'wasmPaths is the onnx-wasm folder');
    });
  });
}

// ─── Rule for the page references (data: URIs are skipped) ──────────────────

describe('page references: data: URIs are skipped, other URLs are not', () => {
  const dir = path.join(ROOT, 'apps', 'some-app');
  const listed = new Set([path.join(dir, 'styles.css')]);
  const icon = '<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27x%27%3E%3C/svg%3E">';

  it('a data: href is skipped (also in upper case)', () => {
    const refs = pageReferences(`${icon}<link rel="icon" href="DATA:image/png;base64,AAAA">`);
    assert.equal(refs.length, 2);
    assert.doesNotThrow(() => assertPageRefsListed(refs, listed, dir));
  });

  it('a relative href must be in the manifest', () => {
    const refs = pageReferences(`${icon}<link rel="stylesheet" href="styles.css">`);
    assert.doesNotThrow(() => assertPageRefsListed(refs, listed, dir));
    const missing = pageReferences('<link rel="stylesheet" href="other.css">');
    assert.throws(() => assertPageRefsListed(missing, listed, dir), /other\.css/);
  });

  it('an http or https href still fails', () => {
    for (const url of ['https://example.com/a.css', 'http://example.com/a.js']) {
      const refs = pageReferences(`<script src="${url}"></script>`);
      assert.throws(() => assertPageRefsListed(refs, listed, dir), /is not a URL/);
    }
  });
});

// ─── The app's worker and registration ───────────────────────────────────────

for (const app of APPS) {
  describe(`${app}: sw.js and main.js`, () => {
    it('sw.js is only an import of the kit worker', () => {
      const file = path.join(appDir(app), 'sw.js');
      const src = read(file);
      assert.deepEqual(staticImports(src), ['../../kit/offline/sw.js']);
      assert.ok(existsSync(path.resolve(appDir(app), '../../kit/offline/sw.js')));
      const rest = stripComments(src).replace(/^\s*import\s+['"][^'"]+['"];?\s*$/m, '').trim();
      assert.equal(rest, '', 'no kit logic copied into sw.js');
    });

    it('main.js imports registerOfflineSafely from kit/offline/register.js', () => {
      const src = read(path.join(appDir(app), 'main.js'));
      assert.ok(staticImports(src).includes('../../kit/offline/register.js'));
      assert.match(stripComments(src), /import\s*\{[^}]*\bregisterOfflineSafely\b[^}]*\}\s*from\s*'\.\.\/\.\.\/kit\/offline\/register\.js'/);
    });

    it('registerOfflineWorker registers ./sw.js with the manifest version', async () => {
      const mod = await import(pathToFileURL(path.join(appDir(app), 'main.js')).href);
      assert.equal(mod.OFFLINE_SW_URL, './sw.js');
      assert.equal(mod.OFFLINE_VERSION, manifestOf(app).version, 'main.js and manifest versions match');

      const calls = [];
      const result = await mod.registerOfflineWorker({
        register: async (opts) => { calls.push(opts); return { scope: 'x' }; },
      });
      assert.deepEqual(result, { scope: 'x' });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].swUrl, './sw.js');
      assert.equal(calls[0].version, manifestOf(app).version);

      // Through the real registerOffline: the module worker URL with ?v=.
      const seen = [];
      const navigatorImpl = {
        serviceWorker: { register: async (url, opts) => { seen.push([url, opts]); return { ok: true }; } },
      };
      await mod.registerOfflineWorker({ navigatorImpl });
      assert.deepEqual(seen, [[`./sw.js?v=${manifestOf(app).version}`, { type: 'module' }]]);
    });

    it('a failing or missing registration returns null and never throws', async (t) => {
      t.mock.method(console, 'warn', () => {});
      const mod = await import(pathToFileURL(path.join(appDir(app), 'main.js')).href);

      assert.equal(await mod.registerOfflineWorker({ register: async () => { throw new Error('rejected'); } }), null);
      assert.equal(await mod.registerOfflineWorker({ register: () => { throw new Error('sync'); } }), null);
      assert.equal(await mod.registerOfflineWorker({ register: async () => undefined }), null);
      assert.equal(await mod.registerOfflineWorker({ navigatorImpl: {} }), null, 'no serviceWorker');
      assert.equal(
        await mod.registerOfflineWorker({
          navigatorImpl: { serviceWorker: { register: async () => { throw new Error('SecurityError'); } } },
        }),
        null,
        'registration rejected by the browser',
      );
    });

    it('registration is deferred (F12): the bootstrap arms an idle timer after createApp() settled and never calls the registration directly', () => {
      const src = stripComments(read(path.join(appDir(app), 'main.js')));
      const marker = "if (typeof window !== 'undefined')";
      const at = src.indexOf(marker);
      assert.ok(at > 0, 'browser bootstrap exists');
      const head = src.slice(0, at);
      const bootstrap = src.slice(at);

      assert.equal(head.split('registerOfflineWorker(').length - 1, 1, 'only the definition, no call inside createApp or elsewhere');
      assert.equal(head.includes('registerOffline('), false, 'main.js calls registerOffline only through the helper');

      const direct = /register:\s*\(\)\s*=>\s*registerOfflineWorker\(\)/;
      assert.match(bootstrap, direct, 'the worker registration is only the callback of the deferred registration');
      assert.equal(bootstrap.replace(direct, '').includes('registerOfflineWorker('), false, 'no other call');
      assert.match(bootstrap, /createDeferredRegistration\(/);
      assert.match(bootstrap, /createApp\(\{\s*offline\s*\}\)[\s\S]*\.catch\([\s\S]*\.then\([\s\S]*offline\.arm\(\)/, 'idle timer armed after createApp, also when it failed to boot');
      assert.doesNotMatch(bootstrap, /await\s/, 'nothing is awaited');
    });

    it('configures the model env from navigator.onLine in the one loader function', () => {
      const src = stripComments(read(path.join(appDir(app), 'main.js')));
      assert.equal(src.split('configureModelEnv(').length - 1, 1, 'configureModelEnv is applied in one place');
      const name = app === 'haunted-mirror' ? 'loadTransformersModule' : 'loadTransformers';
      const body = functionBody(src, name);
      const call = body.indexOf('configureModelEnv(');
      assert.ok(call >= 0, `${name} configures the env`);
      assert.match(body, /offline:\s*!globalThis\.navigator\?\.onLine/);
      // No early return of a cached module before the env is configured.
      assert.doesNotMatch(body.slice(0, call), /\breturn\b/);
    });
  });
}

// ─── The kit worker with an app's manifest (fake self, caches, fetch) ───────

const ORIGIN = 'http://localhost:8080';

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
 * Evaluate kit/offline/sw.js once with a fake worker global whose location is
 * the app's worker. `online: false` makes every fetch fail.
 */
async function startWorker(app, { caches, instance, online = true }) {
  const listeners = {};
  const fetched = [];
  const manifestUrl = `${ORIGIN}/apps/${app}/shell-manifest.json`;
  const fake = {
    location: { href: `${ORIGIN}/apps/${app}/sw.js?v=1` },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fetch: async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      fetched.push(url);
      if (!online) throw new TypeError('Failed to fetch (offline)');
      if (url === manifestUrl) return new Response(read(path.join(appDir(app), 'shell-manifest.json')));
      return new Response(`body:${url}`);
    },
    skipWaiting: () => { fake.skipped = true; },
    clients: { claim: async () => { fake.claimed = true; } },
    skipped: false,
    claimed: false,
  };
  globalThis.self = fake;
  globalThis.caches = caches;
  await import(new URL(`../kit/offline/sw.js?instance=${instance}`, import.meta.url).href);

  return {
    fake,
    fetched,
    async install() {
      globalThis.self = fake;
      let pending;
      listeners.install({ waitUntil: (p) => { pending = p; } });
      await pending;
    },
    async activate() {
      globalThis.self = fake;
      let pending;
      listeners.activate({ waitUntil: (p) => { pending = p; } });
      await pending;
    },
    /** Dispatch a GET fetch event; resolves with the response text. */
    async get(url) {
      globalThis.self = fake;
      let answer;
      listeners.fetch({ request: { method: 'GET', url }, respondWith: (p) => { answer = p; } });
      return (await answer).text();
    },
  };
}

for (const app of APPS) {
  describe(`${app}: kit worker with this app's manifest`, () => {
    const keep = {};
    before(() => { keep.self = globalThis.self; keep.caches = globalThis.caches; });
    after(() => {
      for (const key of ['self', 'caches']) {
        if (keep[key] === undefined) delete globalThis[key];
        else globalThis[key] = keep[key];
      }
    });

    const caches = makeCaches();
    const expectedUrls = () =>
      manifestOf(app).shellUrls.map((e) => new URL(e, `${ORIGIN}/apps/${app}/sw.js?v=1`).href);

    it('install resolves relative entries against the worker and precaches them', async () => {
      const w = await startWorker(app, { caches, instance: `${app}-install` });
      await w.install();

      const cacheNameOf = `${manifestOf(app).cachePrefix}${manifestOf(app).version}`;
      const cached = [...caches.store.get(cacheNameOf).keys()].sort();
      assert.deepEqual(cached, [...new Set(expectedUrls())].sort());
      assert.ok(cached.includes(`${ORIGIN}/apps/${app}/`), 'folder URL of the page');
      assert.ok(cached.includes(`${ORIGIN}/apps/${app}/index.html`));
      assert.ok(cached.includes(`${ORIGIN}/kit/boot.js`));
      assert.ok(cached.includes(`${ORIGIN}/vendor/transformers.js/transformers.module.js`));
      assert.ok(cached.includes(`${ORIGIN}/onnx-wasm/ort-wasm-simd-threaded.wasm`));
      assert.ok(cached.every((u) => u.startsWith(`${ORIGIN}/`)), 'same origin only');
      assert.equal(w.fake.skipped, true);
    });

    it('answers a shell URL from the cache without the network', async () => {
      const w = await startWorker(app, { caches, instance: `${app}-warm` });
      await w.install(); // a second worker instance on the same cache
      const before = w.fetched.length;
      const url = `${ORIGIN}/apps/${app}/index.html`;
      assert.equal(await w.get(url), `body:${url}`);
      assert.equal(w.fetched.length, before, 'no fetch for a cached shell file');
    });

    it('after a restart (no install event) and with the network off, serves the shell from the cache', async () => {
      const w = await startWorker(app, { caches, instance: `${app}-restart`, online: false });
      for (const url of [
        `${ORIGIN}/apps/${app}/`,
        `${ORIGIN}/apps/${app}/main.js`,
        `${ORIGIN}/kit/boot.js`,
        `${ORIGIN}/onnx-wasm/ort-wasm-simd-threaded.asyncify.wasm`,
      ]) {
        assert.equal(await w.get(url), `body:${url}`, url);
      }
      // Anything that is not in the shell goes to the network, which is off.
      await assert.rejects(() => w.get(`${ORIGIN}/somewhere/else.js`), /offline/);
    });

    it('activate after a restart keeps the current cache and the model caches, drops its own old shells and leaves other prefixes alone (REQ-42)', async () => {
      const { cachePrefix, version } = manifestOf(app);
      const current = `${cachePrefix}${version}`;
      const otherApp = app === 'haunted-mirror' ? 'spectrekit-fv-shell-v1' : 'spectrekit-hm-shell-v1';
      await caches.open(`${cachePrefix}0`);
      await caches.open('spectrekit-shell-v0'); // the former naming
      await caches.open(otherApp);
      await caches.open('transformers-cache');
      const w = await startWorker(app, { caches, instance: `${app}-activate`, online: false });
      await w.activate();
      const names = await caches.keys();
      assert.ok(names.includes(current), 'current shell cache kept');
      assert.ok(names.includes('transformers-cache'), 'model cache untouched');
      assert.ok(!names.includes(`${cachePrefix}0`), 'its own old shell cache removed');
      assert.ok(names.includes('spectrekit-shell-v0'), 'cache of the former naming left alone');
      assert.ok(names.includes(otherApp), "the other app's cache left alone");
      assert.equal(w.fake.claimed, true);
    });

    it('activate without a restorable manifest deletes nothing', async (t) => {
      t.mock.method(console, 'warn', () => {});
      const empty = makeCaches();
      await empty.open('spectrekit-shell-v7');
      const w = await startWorker(app, { caches: empty, instance: `${app}-nomanifest`, online: false });
      await w.activate();
      assert.deepEqual(await empty.keys(), ['spectrekit-shell-v7']);
    });
  });
}
