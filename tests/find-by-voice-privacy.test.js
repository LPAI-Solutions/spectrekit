/**
 * tests/find-by-voice-privacy.test.js
 *
 * Task 7 — privacy and network counter integration, in Node.
 *
 * The real kit/net counter (install, getTotals, reset) and the real
 * apps/find-by-voice/counter-panel.js run together. Only the lowest layer
 * is faked: globalThis.fetch (before install) and the panel's DOM and
 * timers. No jsdom, no network.
 *
 * What Node cannot show (a real warmed CacheStorage, a real page reload,
 * the panel in a real browser) is a team step in the browser check; see
 * task 7 in .kiro/specs/find-by-voice/tasks.md.
 *
 * → REQ-FV-31, REQ-FV-32, REQ-FV-33, AC-FV-30, AC-FV-31, AC-FV-32
 */

import { describe, it, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import fc from 'fast-check';

import { install, getTotals, reset } from '../kit/net/index.js';
import { ALLOWED_ORIGINS } from '../kit/net/allowlist.js';
import {
  start,
  stop,
  _setDocument,
  _setGetTotals,
  _setTimers,
  _render,
} from '../apps/find-by-voice/counter-panel.js';

// ─── Fake fetch, installed under the real kit/net wrapper ───────────────────

const fetchCalls = [];

async function fakeFetch(input) {
  const url = typeof input === 'string' ? input : String(input);
  fetchCalls.push(url);
  const size = (fetchCalls.length % 7) * 100 + 10;
  return new Response('x'.repeat(size), {
    headers: { 'content-length': String(size) },
  });
}

/** Let kit/net's asynchronous byte measurement finish recording. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function fetchVia(url) {
  await globalThis.fetch(url);
  await flush();
}

// ─── Minimal DOM fake for the panel ─────────────────────────────────────────

class FakeElement {
  constructor(tag, id = null) {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.children = [];
    this.textContent = '';
  }
  appendChild(child) { this.children.push(child); return child; }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    return child;
  }
  get firstChild() { return this.children[0] ?? null; }
}

function makeDoc() {
  const byId = new Map();
  for (const [tag, id] of [['span', 'counter-label'], ['dl', 'counter-origins']]) {
    byId.set(id, new FakeElement(tag, id));
  }
  return {
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => new FakeElement(tag),
  };
}

let doc;

before(() => {
  globalThis.fetch = fakeFetch;
  install();
});

beforeEach(() => {
  fetchCalls.length = 0;
  reset();
  doc = makeDoc();
  _setDocument(doc);
  _setGetTotals(getTotals); // the real kit/net counter
  _setTimers(() => 1, () => {});
});

afterEach(() => stop());

const label = () => doc.getElementById('counter-label').textContent;

// ─── Warm start ──────────────────────────────────────────────────────────────

describe('warm start (REQ-FV-32, AC-FV-30)', () => {
  it('a page start served from cache makes no request: count 0 and "Since load: 0 requests"', async () => {
    start();
    await flush();
    _render();
    assert.equal(fetchCalls.length, 0);
    assert.equal(getTotals().requestCount, 0);
    assert.equal(label(), 'Since load: 0 requests');
    assert.equal(doc.getElementById('counter-origins').children.length, 0);
  });

  it('after a cold download the panel is non-zero, and a fresh load (reset) shows zero again', async () => {
    start();
    await fetchVia('https://huggingface.co/onnx-community/dfine_s_coco-ONNX/model.onnx');
    _render();
    assert.equal(getTotals().requestCount, 1);
    assert.ok(label().includes('1 requests'), label());

    reset();
    _render();
    assert.equal(getTotals().requestCount, 0);
    assert.equal(label(), 'Since load: 0 requests');
  });

  it('the page ships with the zero label before any script runs', () => {
    const html = readFileSync(new URL('../apps/find-by-voice/index.html', import.meta.url), 'utf8');
    assert.match(html, /<span id="counter-label">Since load: 0 requests<\/span>/);
  });
});

// ─── Panel count equals the counter (AC-FV-31) ──────────────────────────────

describe('panel count equals getTotals().requestCount', () => {
  it('after N simulated model fetches the panel shows N and the per-origin bytes add up', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...ALLOWED_ORIGINS), { maxLength: 15 }),
        async (origins) => {
          fetchCalls.length = 0;
          reset();
          doc = makeDoc();
          _setDocument(doc);

          for (let i = 0; i < origins.length; i++) {
            await globalThis.fetch(`${origins[i]}/model-${i}.onnx`);
          }
          await flush();
          _render();

          const totals = getTotals();
          assert.equal(totals.requestCount, origins.length);
          if (origins.length === 0) {
            assert.equal(label(), 'Since load: 0 requests');
          } else {
            assert.ok(label().startsWith(`Since load: ${origins.length} requests`), label());
            assert.ok(label().includes(String(totals.totalBytes)), label());
          }

          const sum = doc.getElementById('counter-origins').children
            .filter((c) => c.tagName === 'DD')
            .map((c) => Number.parseInt(c.textContent, 10))
            .reduce((a, b) => a + b, 0);
          assert.equal(sum, totals.totalBytes);
          assert.equal(totals.violations, 0);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('a poll tick reflects fetches made since the last tick', async () => {
    let tick = null;
    _setTimers((fn) => { tick = fn; return 1; }, () => {});
    start();
    assert.equal(label(), 'Since load: 0 requests');
    await fetchVia('https://huggingface.co/a');
    await fetchVia('https://huggingface.co/b');
    tick();
    assert.ok(label().includes('2 requests'), label());
  });
});

// ─── Static privacy checks on the app (AC-FV-32) ────────────────────────────

describe('app contains no foreign origins (REQ-FV-33)', () => {
  const dir = new URL('../apps/find-by-voice/', import.meta.url);
  const files = readdirSync(dir).filter((f) => /\.(html|css|js)$/.test(f));

  it('finds the app files', () => {
    for (const f of ['index.html', 'styles.css', 'main.js', 'camera.js', 'mic.js']) {
      assert.ok(files.includes(f), f);
    }
  });

  for (const file of files) {
    it(`${file} references no URL outside the allow-list`, () => {
      const content = readFileSync(new URL(file, dir), 'utf8');
      const urls = content.match(/https?:\/\/[^\s"'`)]+/g) ?? [];
      for (const u of urls) {
        assert.ok(ALLOWED_ORIGINS.some((o) => u.startsWith(o)), `${file} references ${u}`);
      }
    });
  }

  it('index.html loads only same-origin scripts, styles and images', () => {
    const html = readFileSync(new URL('index.html', dir), 'utf8');
    for (const [, url] of html.matchAll(/\b(?:src|href)\s*=\s*"([^"]*)"/g)) {
      assert.ok(!/^(?:[a-z]+:)?\/\//i.test(url), `external reference ${url}`);
    }
  });

  it('main.js starts the counter panel and takes the counter from kit/net', () => {
    const main = readFileSync(new URL('main.js', dir), 'utf8');
    assert.match(main, /from '\.\/counter-panel\.js'/);
    assert.match(main, /from '\.\.\/\.\.\/kit\/net\/index\.js'/);
  });

  it('no app script uses storage other than sessionStorage, or captures frames itself', () => {
    for (const file of files.filter((f) => f.endsWith('.js'))) {
      const content = readFileSync(new URL(file, dir), 'utf8');
      assert.ok(!/localStorage|indexedDB|document\.cookie/.test(content), `${file}: storage`);
      assert.ok(!/toDataURL|captureStream|drawImage|getImageData/.test(content), `${file}: frame capture`);
    }
  });
});
