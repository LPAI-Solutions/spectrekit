/**
 * tests/find-by-voice-heard-line.test.js
 *
 * Find by Voice task 20: show what the app heard (REQ-FV-65), AC-FV-76 – AC-FV-80,
 * AC-FV-82, property P-FV-12.
 *
 * Node only: purpose-built DOM fakes, the real ui.js and main.js, test doubles
 * for camera, microphone, hear and speech. Written before the code (red first).
 * The browser part (AC-FV-83) is a team step.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fc from 'fast-check';

import { createApp, isCancelWord, MESSAGES, OFFLINE_VERSION } from '../apps/find-by-voice/main.js';
import * as ui from '../apps/find-by-voice/ui.js';
import {
  formatHeardLine,
  parseDiagSwitch,
  HEARD_PREFIX,
  HEARD_NOTHING,
  HEARD_MAX_CHARS,
} from '../apps/find-by-voice/heard-line.js';
import { measureSamples } from '../kit/hear/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'apps', 'find-by-voice');
const read = (name) => readFileSync(join(APP, name), 'utf8');
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ─── Fakes (same shape as tests/find-by-voice-main.test.js) ─────────────────

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.checked = false;
    this.children = [];
    this.htmlWrites = [];
    this._attrs = new Map();
    this._listeners = new Map();
  }
  set innerHTML(value) { this.htmlWrites.push(value); }
  setAttribute(n, v) { this._attrs.set(n, String(v)); }
  getAttribute(n) { return this._attrs.has(n) ? this._attrs.get(n) : null; }
  removeAttribute(n) { this._attrs.delete(n); }
  hasAttribute(n) { return this._attrs.has(n); }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) { this.children.splice(this.children.indexOf(c), 1); return c; }
  get firstChild() { return this.children[0] ?? null; }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  focus() {}
  keyDown(key) {
    for (const cb of this._listeners.get('keydown') ?? []) cb({ type: 'keydown', key, preventDefault() {} });
  }
}

class FakeDocument {
  constructor() {
    this.els = new Map(
      ['find-btn', 'result-region', 'heard-line', 'mode-badge', 'speak-toggle', 'object-list']
        .map((id) => [id, new FakeElement(id)]),
    );
  }
  getElementById(id) { return this.els.get(id) ?? null; }
  createElement() { return new FakeElement(null); }
  addEventListener() {}
}

class FakeStorage {
  constructor() { this.map = new Map(); this.writes = 0; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.writes += 1; this.map.set(k, String(v)); }
}

const flush = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 6; i += 1) await flush(); }

/** Hear stub: each listenOnce() takes the next answer (a string or a result object). */
function makeHear(script) {
  const h = {
    calls: 0,
    script: [...script],
    async listenOnce() {
      h.calls += 1;
      const next = h.script.shift();
      if (next === undefined) return new Promise(() => {}); // waits until the cycle is stopped
      const result = typeof next === 'string' ? { text: next } : next;
      return { startMs: 0, endMs: 1, ...result };
    },
  };
  return h;
}

const heard = (text, durationS, peakPct) => ({ text, durationS, peakPct });

function rig({ script = [], match = () => null, locationSearch } = {}) {
  const doc = new FakeDocument();
  const store = new FakeStorage();
  ui._setDocument(doc);
  ui._setSessionStorage(store);

  const eventTarget = new EventTarget();
  const spoken = [];
  const log = { searches: [] };
  const camera = { async init() {}, start() {}, stop() {} };
  const mic = { async init() {}, stop() { return Promise.resolve(); } };
  const hear = makeHear(script);
  const speak = { speak(t) { spoken.push(t); }, setEnabled() {}, cancel() {} };
  const search = (cfg) => {
    const handle = Promise.resolve({ outcome: 'pending' });
    handle.cancel = () => {};
    handle.cfg = cfg;
    log.searches.push(handle);
    return handle;
  };

  const deps = {
    boot: async () => ({ capabilities: { gpuReady: false } }),
    camera,
    mic,
    hear,
    speak,
    counterPanel: { start() {} },
    ui,
    search,
    matchClass: match,
    document: doc,
    eventTarget,
    cameraConfig: { eventTarget },
    micConfig: { eventTarget },
    setTimeout: (fn, ms) => ({ fn, ms }),
    clearTimeout: () => {},
  };
  if (locationSearch !== undefined) deps.locationSearch = locationSearch;

  return {
    doc, store, hear, spoken, log,
    find: doc.getElementById('find-btn'),
    region: doc.getElementById('result-region'),
    line: doc.getElementById('heard-line'),
    create: () => createApp(deps),
  };
}

afterEach(() => ui._reset());

const CUP = (t) => (t.includes('cup') ? { cls: 'cup', ambiguous: false } : null);

// ─── heard-line.js (pure) ───────────────────────────────────────────────────

describe('formatHeardLine and parseDiagSwitch', () => {
  it('constants', () => {
    assert.equal(HEARD_PREFIX, 'I heard: ');
    assert.equal(HEARD_NOTHING, 'I heard: nothing.');
    assert.equal(HEARD_MAX_CHARS, 80);
  });

  it('a transcript is shown after "I heard: "; empty and white space say nothing', () => {
    assert.equal(formatHeardLine('hello there', null), 'I heard: hello there');
    assert.equal(formatHeardLine('', null), 'I heard: nothing.');
    assert.equal(formatHeardLine('   \n ', null), 'I heard: nothing.');
    assert.equal(formatHeardLine(undefined, null), 'I heard: nothing.');
  });

  it('85 characters are cut to 80 plus an ellipsis; exactly 80 are not cut', () => {
    const t85 = 'abcdefghij'.repeat(8) + 'vwxyz';
    assert.equal(t85.length, 85);
    assert.equal(formatHeardLine(t85, null), `I heard: ${t85.slice(0, 80)}…`);
    const t80 = t85.slice(0, 80);
    assert.equal(formatHeardLine(t80, null), `I heard: ${t80}`);
    const t81 = `${t80}x`;
    assert.equal(formatHeardLine(t81, null), `I heard: ${t80}…`);
  });

  it('the cut counts characters, so a pair of UTF-16 units is never split', () => {
    const t = '😀'.repeat(81);
    const line = formatHeardLine(t, null);
    assert.equal(line, `I heard: ${'😀'.repeat(80)}…`);
  });

  it('with measured numbers the line ends with " (S s of sound, level L %)"', () => {
    assert.equal(
      formatHeardLine('cup', { durationS: 2, peakPct: 25 }),
      'I heard: cup (2.0 s of sound, level 25 %)',
    );
    assert.equal(
      formatHeardLine('', { durationS: 0, peakPct: 0 }),
      'I heard: nothing. (0.0 s of sound, level 0 %)',
    );
    assert.equal(
      formatHeardLine('x', { durationS: 1.26, peakPct: 99.6 }),
      'I heard: x (1.3 s of sound, level 100 %)',
    );
  });

  it('missing, negative, non-finite and out-of-range numbers are made safe', () => {
    assert.equal(formatHeardLine('x', {}), 'I heard: x (0.0 s of sound, level 0 %)');
    assert.equal(
      formatHeardLine('x', { durationS: -4, peakPct: -7 }),
      'I heard: x (0.0 s of sound, level 0 %)',
    );
    assert.equal(
      formatHeardLine('x', { durationS: Number.NaN, peakPct: Infinity }),
      'I heard: x (0.0 s of sound, level 0 %)',
    );
    assert.equal(
      formatHeardLine('x', { durationS: 1, peakPct: 250 }),
      'I heard: x (1.0 s of sound, level 100 %)',
    );
  });

  it('only diag=1 in the query turns the numbers on', () => {
    assert.equal(parseDiagSwitch('?diag=1'), true);
    assert.equal(parseDiagSwitch('?a=2&diag=1'), true);
    assert.equal(parseDiagSwitch('?diag=1&a=2'), true);
    for (const off of ['', '?', '?diag', '?diag=0', '?diag=10', '?xdiag=1', '?diag=true', undefined, null, 5]) {
      assert.equal(parseDiagSwitch(off), false, String(off));
    }
  });
});

// ─── P-FV-12 ────────────────────────────────────────────────────────────────

describe('P-FV-12: the shown line', () => {
  it('is "I heard: " + a prefix of at most 80 characters (+ "…" when cut), or "I heard: nothing.", then the two numbers only with the switch', () => {
    fc.assert(
      fc.property(
        fc.fullUnicodeString({ maxLength: 200 }),
        fc.array(fc.float({ min: -3, max: 3, noNaN: true }), { maxLength: 300 }),
        fc.boolean(),
        (transcript, values, diag) => {
          const m = measureSamples(Float32Array.from(values));
          assert.ok(m.peakPct >= 0 && m.peakPct <= 100, 'level in 0..100');

          const line = formatHeardLine(transcript, diag ? m : null);
          const suffix = diag ? ` (${m.durationS.toFixed(1)} s of sound, level ${m.peakPct} %)` : '';
          assert.ok(line.endsWith(suffix), 'numbers only with the switch, at the end');
          const body = line.slice(0, line.length - suffix.length);

          if (transcript.trim() === '') {
            assert.equal(body, 'I heard: nothing.');
            return;
          }
          assert.ok(body.startsWith('I heard: '));
          const shown = body.slice('I heard: '.length);
          const chars = Array.from(transcript);
          if (chars.length > 80) {
            assert.ok(shown.endsWith('…'), 'cut text ends with an ellipsis');
            const prefix = shown.slice(0, -1);
            assert.ok(Array.from(prefix).length <= 80);
            assert.equal(prefix, chars.slice(0, 80).join(''));
            assert.ok(transcript.startsWith(prefix), 'a prefix of the transcript');
          } else {
            assert.equal(shown, transcript, 'short text is shown whole, without an ellipsis');
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('through the app: the line in the page is that line for the trimmed transcript, with and without the switch', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ maxLength: 120 }).filter((t) => !isCancelWord(t)),
        fc.boolean(),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 50 }),
        async (transcript, diag, peakPct, tenths) => {
          const durationS = tenths / 10;
          const r = rig({
            script: [heard(transcript, durationS, peakPct), heard(transcript, durationS, peakPct)],
            locationSearch: diag ? '?diag=1' : '',
          });
          await r.create();
          r.find.keyDown('Enter');
          await settle();
          const expected = formatHeardLine(transcript.trim(), diag ? { durationS, peakPct } : null);
          assert.equal(r.line.textContent, expected);
          // Team fix 3 Dec: two empty listens blame the microphone, not the word.
          assert.equal(r.region.textContent, transcript.trim() ? MESSAGES.unknown : MESSAGES.heardNothing);
          ui._reset();
        },
      ),
      { numRuns: 40 },
    );
  });
});

// ─── The app: what is shown, and when ───────────────────────────────────────

describe('AC-FV-76: without the switch', () => {
  it('after the first listen: the retry is said and the line shows the first transcript, no numbers', async () => {
    const r = rig({ script: [heard('where is the bluff', 2, 25)] }); // the second listen waits
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, MESSAGES.retry);
    assert.equal(r.line.textContent, 'I heard: where is the bluff');
  });

  it('after the second listen: "I do not know that one." and the line of the second transcript', async () => {
    const r = rig({ script: [heard('where is the bluff', 2, 25), heard('blah blah', 1.5, 10)] });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, MESSAGES.unknown);
    assert.equal(r.line.textContent, 'I heard: blah blah', 'the second listen replaces the first');
  });

  it('an empty transcript says "I heard: nothing."', async () => {
    const r = rig({ script: [heard('', 0, 0), heard('  ', 0, 0)] });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, MESSAGES.heardNothing);
    assert.equal(r.line.textContent, 'I heard: nothing.');
  });

  it('a hear result without the two numbers still works', async () => {
    const r = rig({ script: ['blah', 'blah'] });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, 'I heard: blah');
  });

  it('85 characters: 80 plus an ellipsis', async () => {
    const t85 = 'abcdefghij'.repeat(8) + 'vwxyz';
    const r = rig({ script: [t85, t85] });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, `I heard: ${t85.slice(0, 80)}…`);
  });

  it('"<b>" appears literally: set as text, never as HTML', async () => {
    const r = rig({ script: ['say <b>cup</b> <img src=x>'] });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, 'I heard: say <b>cup</b> <img src=x>');
    assert.deepEqual(r.line.htmlWrites, []);
    assert.equal(r.line.children.length, 0);
  });
});

describe('AC-FV-77: with ?diag=1', () => {
  it('the line ends with " (S s of sound, level L %)"', async () => {
    const r = rig({ script: [heard('blah', 2, 25)], locationSearch: '?diag=1' });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, 'I heard: blah (2.0 s of sound, level 25 %)');
  });

  it('an empty transcript also ends with the numbers', async () => {
    const r = rig({ script: [heard('', 0, 0), heard('', 0, 0)], locationSearch: '?diag=1' });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, 'I heard: nothing. (0.0 s of sound, level 0 %)');
  });

  it('the switch comes from location.search and is read once, when the app starts', async () => {
    const location = { search: '?diag=1' };
    globalThis.location = location;
    try {
      const r = rig({ script: [heard('blah', 2, 25)] }); // no test injection: the real source
      await r.create();
      location.search = ''; // a later change of the address is not read again
      r.find.keyDown('Enter');
      await settle();
      assert.equal(r.line.textContent, 'I heard: blah (2.0 s of sound, level 25 %)');
    } finally {
      delete globalThis.location;
    }
  });

  it('other addresses give no numbers', async () => {
    for (const search of ['?diag=10', '?xdiag=1', '?diag=0', '']) {
      const r = rig({ script: [heard('blah', 2, 25)], locationSearch: search });
      await r.create();
      r.find.keyDown('Enter');
      await settle();
      assert.equal(r.line.textContent, 'I heard: blah', search);
      ui._reset();
    }
  });
});

describe('AC-FV-76: what clears the line', () => {
  it('a listen that matches a class clears the line of the listen before', async () => {
    const r = rig({ script: ['blah', 'find my cup'], match: CUP });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(app.state.phase, 'searching');
    assert.equal(r.line.textContent, '');
  });

  it('a cancel word clears it', async () => {
    const r = rig({ script: ['blah', 'stop'], match: CUP });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(app.state.phase, 'ready');
    assert.equal(r.line.textContent, '');
  });

  it('a too-long result clears it', async () => {
    const r = rig({
      script: ['blah', 'a very long sentence indeed'],
      match: (t) => (t.startsWith('a very') ? { tooLong: true } : null),
    });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.region.textContent, MESSAGES.tooLong);
    assert.equal(r.line.textContent, '');
  });

  it('the next Find clears it before anything is heard', async () => {
    const r = rig({ script: ['blah', 'blah'] });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, 'I heard: blah');
    r.find.keyDown('Enter'); // the next cycle waits for a listen that never comes
    await settle();
    assert.equal(r.region.textContent, MESSAGES.promptShort);
    assert.equal(r.line.textContent, '');
  });

  it('the next Lights Out start clears it', async () => {
    const r = rig({ script: ['blah', 'blah'] });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, 'I heard: blah');
    void app.onLightsOut();
    await settle();
    assert.equal(app.state.phase, 'listening');
    assert.equal(r.line.textContent, '');
  });

  it('a list choice clears it', async () => {
    const r = rig({ script: ['blah', 'blah'] });
    const app = await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, 'I heard: blah');
    await app.onChoose('cup');
    await settle();
    assert.equal(app.state.phase, 'searching');
    assert.equal(r.line.textContent, '');
  });
});

describe('AC-FV-79: shown only', () => {
  const SECRET = 'zebra-quartz-7731';

  it('the spoken messages are exactly as before, with and without the switch', async () => {
    for (const locationSearch of ['', '?diag=1']) {
      const r = rig({ script: [heard(SECRET, 2, 25), heard('', 0, 0)], locationSearch });
      await r.create();
      r.find.keyDown('Enter');
      await settle();
      assert.deepEqual(r.spoken, [MESSAGES.prompt, MESSAGES.retry, MESSAGES.unknown], locationSearch);
      assert.equal(r.region.textContent, MESSAGES.unknown, 'the result region keeps its own text');
      ui._reset();
    }
  });

  it('nothing is written to sessionStorage and nothing is logged to the console', async (t) => {
    const calls = [];
    for (const name of ['log', 'info', 'debug', 'warn', 'error', 'trace']) {
      t.mock.method(console, name, (...args) => { calls.push([name, args]); });
    }
    const r = rig({ script: [heard(SECRET, 2, 25), heard(SECRET, 2, 25)], locationSearch: '?diag=1' });
    await r.create();
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.line.textContent, `I heard: ${SECRET} (2.0 s of sound, level 25 %)`);
    assert.equal(r.store.writes, 0, 'no sessionStorage write');
    assert.equal(r.store.map.size, 0);
    assert.deepEqual(calls, [], 'no console call');
  });
});

// ─── Page and source ────────────────────────────────────────────────────────

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'source', 'track', 'wbr']);

function parseHtml(html) {
  const root = { tag: '#document', attrs: {}, children: [], parent: null, text: '' };
  const stack = [root];
  const re = /<(!doctype|!--[\s\S]*?--|\/?[a-zA-Z][^\s>/]*)[^>]*>/gi;
  let cursor = 0;
  let m;
  while ((m = re.exec(html)) !== null) {
    const between = html.slice(cursor, m.index).trim();
    const top = stack[stack.length - 1];
    if (between) top.children.push({ tag: '#text', attrs: {}, children: [], parent: top, text: between });
    cursor = m.index + m[0].length;
    const raw = m[0];
    if (raw.startsWith('<!')) continue;
    const tag = raw.replace(/^<\/?/, '').replace(/\/?>$/, '').trim().split(/\s/)[0].toLowerCase();
    if (raw.startsWith('</')) {
      const idx = stack.findIndex((n, i) => i > 0 && n.tag === tag);
      if (idx > 0) stack.length = idx;
      continue;
    }
    const attrs = {};
    const body = raw.replace(/^<\/?[a-zA-Z][^\s>/]*/i, '').replace(/\/?>$/, '');
    const attrRe = /([^\s=]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+))?/g;
    let a;
    while ((a = attrRe.exec(body)) !== null) {
      attrs[a[1].toLowerCase()] = a[2] !== undefined ? (a[4] ?? a[3] ?? a[2]) : '';
    }
    const node = { tag, attrs, children: [], parent: top, text: '' };
    top.children.push(node);
    if (!VOID.has(tag) && !raw.endsWith('/>')) stack.push(node);
  }
  return root;
}

const all = (node, out = []) => { out.push(node); node.children.forEach((c) => all(c, out)); return out; };
const textOf = (n) => (n.tag === '#text' ? n.text : n.children.map(textOf).join(' '));

describe('AC-FV-80: the page', () => {
  const html = read('index.html');
  const doc = parseHtml(html);
  const nodes = all(doc);
  const byId = (id) => nodes.filter((n) => n.attrs.id === id);

  it('#heard-line is directly after #result-region, outside every live region, and not live itself', () => {
    const [line] = byId('heard-line');
    const [region] = byId('result-region');
    assert.equal(byId('heard-line').length, 1);
    assert.ok(line && region);
    const siblings = line.parent.children.filter((c) => c.tag !== '#text');
    assert.equal(siblings[siblings.indexOf(line) - 1], region, 'directly after the result region');
    assert.equal(line.parent, region.parent);
    for (let n = line; n && n.tag !== '#document'; n = n.parent) {
      assert.equal(n.attrs['aria-live'], undefined, `${n.tag}#${n.attrs.id ?? ''} is not a live region`);
      assert.ok(!['status', 'alert', 'log'].includes(n.attrs.role), 'no live role');
    }
    assert.equal(line.attrs.tabindex, undefined, 'not a Tab stop');
    assert.equal(line.attrs.hidden, undefined);
    assert.equal(region.attrs['aria-live'], 'assertive', 'the result region is unchanged');
  });

  it('every id that existed before is still there exactly once, and the safety text is unchanged', () => {
    for (const id of [
      'safety-text', 'permission-explainer', 'usage-hint', 'preview', 'mode-badge', 'find-btn',
      'lights-out-btn', 'stop-btn', 'lights-out-hint', 'result-region', 'object-list-label',
      'object-list-hint', 'object-list', 'guidance-row', 'guidance-toggle', 'guidance-note',
      'speak-toggle', 'counter-panel', 'counter-label', 'counter-origins', 'lights-out-layer',
    ]) {
      assert.equal(byId(id).length, 1, id);
    }
    assert.equal(
      textOf(byId('safety-text')[0]).replace(/\s+/g, ' ').trim(),
      'Not a mobility aid. Do not use it to identify medication or cross streets.',
    );
  });
});

describe('AC-FV-79 / AC-FV-80 / AC-FV-82: source of the new code', () => {
  it('heard-line.js has no storage, cache, console, network, HTML or import code and no URL', () => {
    const src = stripComments(read('heard-line.js'));
    assert.doesNotMatch(
      src,
      /localStorage|sessionStorage|indexedDB|\bcaches\b|document\.cookie|console\.|fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|outerHTML|insertAdjacentHTML|document\.|^\s*import\s/m,
    );
    assert.deepEqual(read('heard-line.js').match(/https?:\/\/[^\s"'<>)]+/g) ?? [], []);
  });

  it('setHeardLine in ui.js sets textContent and nothing else', () => {
    const src = read('ui.js');
    const m = /export function setHeardLine\b[\s\S]*?\n}\n/.exec(src);
    assert.ok(m, 'setHeardLine exists');
    assert.match(m[0], /textContent\s*=/);
    assert.doesNotMatch(m[0], /innerHTML|outerHTML|insertAdjacentHTML|Storage|console\.|fetch/);
  });

  it('main.js keeps the line out of speech: no speak() call mentions it', () => {
    const src = stripComments(read('main.js'));
    for (const m of src.matchAll(/speak(?:Mod)?\.speak\(([^)]*)\)/g)) {
      assert.doesNotMatch(m[1], /heard|Heard/, m[0]);
    }
  });

  it('the shell lists heard-line.js; OFFLINE_VERSION and the manifest version are equal and raised from 9', () => {
    const manifest = JSON.parse(read('shell-manifest.json'));
    assert.ok(manifest.shellUrls.includes('./heard-line.js'));
    assert.equal(OFFLINE_VERSION, manifest.version);
    assert.ok(Number(manifest.version) >= 10, 'raised from 9');
  });
});
