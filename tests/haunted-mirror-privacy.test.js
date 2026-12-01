/**
 * tests/haunted-mirror-privacy.test.js
 *
 * Task 10 — privacy and network counter integration, in Node.
 *
 * The real kit/net counter (install, getTotals, reset) and the real
 * apps/haunted-mirror/counter-panel.js run together. Only the lowest
 * layer is faked: globalThis.fetch (before install) and the panel's DOM
 * and timers. No jsdom, no network.
 *
 * What Node cannot show (a real warmed CacheStorage, a real page reload,
 * the panel in a real browser) is a team step in the browser check; see
 * task 10 in .kiro/specs/haunted-mirror/tasks.md.
 *
 * → REQ-HM-8, REQ-HM-26, AC-HM-25, P-HM-5
 */

import { describe, it, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
} from '../apps/haunted-mirror/counter-panel.js';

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
function flush() {
  return new Promise((resolve) => setImmediate(resolve));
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

afterEach(() => {
  stop();
});

const label = () => doc.getElementById('counter-label').textContent;

// ─── Warm start: nothing is fetched, the panel says zero ────────────────────

describe('warm start (REQ-HM-8, REQ-HM-26, AC-HM-25)', () => {
  it('a page start that is served from cache makes no request: count 0 and "Since load: 0 requests"', async () => {
    // A warm reload: the models come from CacheStorage, so nothing is fetched.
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
    await fakeFetchVia('https://huggingface.co/onnx-community/dfine_s_coco-ONNX/model.onnx');
    _render();
    assert.ok(getTotals().requestCount === 1);
    assert.ok(label().includes('1 requests'), label());

    // A reload starts a fresh counter; the warmed cache then needs no fetch.
    reset();
    _render();
    assert.equal(getTotals().requestCount, 0);
    assert.equal(label(), 'Since load: 0 requests');
  });

  it('the page ships with the zero label before any script runs', () => {
    const html = readFileSync(new URL('../apps/haunted-mirror/index.html', import.meta.url), 'utf8');
    assert.match(html, /<span id="counter-label">Since load: 0 requests<\/span>/);
  });
});

async function fakeFetchVia(url) {
  await globalThis.fetch(url);
  await flush();
}

// ─── P-HM-5: the panel count equals the counter ─────────────────────────────

describe('P-HM-5: panel count equals getTotals().requestCount', () => {
  it('after N simulated model fetches the panel shows N (and the per-origin bytes add up)', async () => {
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
            assert.ok(
              label().startsWith(`Since load: ${origins.length} requests`),
              label(),
            );
            assert.ok(label().includes(String(totals.totalBytes)), label());
          }

          const dds = doc.getElementById('counter-origins').children
            .filter((c) => c.tagName === 'DD')
            .map((c) => Number.parseInt(c.textContent, 10));
          const sum = dds.reduce((a, b) => a + b, 0);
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
    await fakeFetchVia('https://huggingface.co/a');
    await fakeFetchVia('https://huggingface.co/b');
    tick();
    assert.ok(label().includes('2 requests'), label());
  });
});

// ─── Static privacy checks on the page ──────────────────────────────────────

describe('page contains no foreign origins (REQ-HM-8)', () => {
  for (const file of ['index.html', 'styles.css']) {
    it(`${file} references no URL outside the allow-list`, () => {
      const text = readFileSync(new URL(`../apps/haunted-mirror/${file}`, import.meta.url), 'utf8');
      const urls = text.match(/https?:\/\/[^\s"')]+/g) ?? [];
      for (const u of urls) {
        assert.ok(
          ALLOWED_ORIGINS.some((o) => u.startsWith(o)),
          `${file} references ${u}`,
        );
      }
    });
  }

  it('main.js starts the counter panel from the app, not from kit/', () => {
    const main = readFileSync(new URL('../apps/haunted-mirror/main.js', import.meta.url), 'utf8');
    assert.match(main, /from '\.\/counter-panel\.js'/);
    assert.match(main, /from '\.\.\/\.\.\/kit\/net\/index\.js'/);
  });
});
