/**
 * Tests for Lights Out in Find by Voice (tasks 16 and 17, REQ-FV-55 – REQ-FV-62,
 * AC-FV-65 – AC-FV-72, P-FV-LO-1 – P-FV-LO-3).
 *
 * Node only. The real path: createApp() from main.js with the real ui.js,
 * search-loop.js, guidance.js, guidance-player.js (fake AudioContext) and the
 * real key and click bindings, on purpose-built DOM fakes. Test doubles stand
 * in only for the camera, the microphone, speech recognition and speech
 * output, as in the other Find by Voice tests. Events are made the way the
 * user or the device makes them: a click or key press, `see:result` events,
 * the search timer, Escape, `see:error`. No handler is called directly.
 *
 * P-FV-LO-3 and the static checks use the real index.html and styles.css.
 * Not covered here (team step in the browser check, AC-FV-73): NVDA and
 * VoiceOver, the real fade, and how the black layer looks.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';

import {
  createApp,
  MESSAGES,
  OFFLINE_VERSION,
} from '../apps/find-by-voice/main.js';
import * as ui from '../apps/find-by-voice/ui.js';
import { search as realSearch } from '../apps/find-by-voice/search-loop.js';
import { GuidancePlayer } from '../apps/find-by-voice/guidance-player.js';
import {
  LIGHTS_EVENTS,
  ENDING_EVENTS,
  initialLightsState,
  reduceLights,
  planLightsSettings,
} from '../apps/find-by-voice/lights-out.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const APP = path.join(ROOT, 'apps', 'find-by-voice');
const read = (name) => readFileSync(path.join(APP, name), 'utf8');
const norm = (s) => s.replace(/\s+/g, ' ').trim();

// ─── DOM fakes ──────────────────────────────────────────────────────────────

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.key = init.key ?? '';
    this.target = init.target ?? null;
    this.defaultPrevented = false;
  }
  preventDefault() { this.defaultPrevented = true; }
}

class FakeElement {
  constructor(id, tag = 'div', attrs = {}) {
    this.id = id;
    this.tag = tag;
    this.textContent = '';
    this.checked = true;
    this.children = [];
    this.doc = null;
    this._attrs = new Map(Object.entries(attrs));
    this._listeners = new Map();
  }
  setAttribute(n, v) { this._attrs.set(n, String(v)); }
  getAttribute(n) { return this._attrs.has(n) ? this._attrs.get(n) : null; }
  removeAttribute(n) { this._attrs.delete(n); }
  hasAttribute(n) { return this._attrs.has(n); }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    return c;
  }
  get firstChild() { return this.children[0] ?? null; }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  dispatch(ev) { for (const cb of this._listeners.get(ev.type) ?? []) cb(ev); }
  closest(selector) { return selector === 'button' && this.tag === 'button' ? this : null; }
  focus() {}
  keyDown(key) { this.dispatch(new FakeEvent('keydown', { key, target: this })); }
  keyUp(key) { this.dispatch(new FakeEvent('keyup', { key, target: this })); }
  /** A disabled button gets no click; the click then bubbles to the document. */
  click() {
    if (this.hasAttribute('disabled')) return;
    const ev = new FakeEvent('click', { target: this });
    this.dispatch(ev);
    this.doc?.dispatch(ev);
  }
  change() { this.dispatch(new FakeEvent('change', { target: this })); }
}

class FakeDocument {
  constructor() {
    this.els = new Map();
    this._listeners = new Map();
    const add = (id, tag, attrs) => {
      const e = new FakeElement(id, tag, attrs);
      e.doc = this;
      this.els.set(id, e);
    };
    // Mirrors index.html: the layer is aria-hidden from the start, Stop is disabled.
    add('find-btn', 'button', { 'aria-busy': 'false' });
    add('lights-out-btn', 'button');
    add('stop-btn', 'button', { disabled: '' });
    add('extra-btn', 'button'); // "any button": not in the page today
    add('result-region', 'p');
    add('mode-badge', 'p');
    add('speak-toggle', 'input');
    add('guidance-toggle', 'input');
    add('object-list', 'ul');
    add('lights-out-layer', 'div', { 'aria-hidden': 'true', 'data-on': 'false' });
  }
  getElementById(id) { return this.els.get(id) ?? null; }
  createElement(tag) { return new FakeElement(null, tag); }
  addEventListener(t, cb) {
    if (!this._listeners.has(t)) this._listeners.set(t, []);
    this._listeners.get(t).push(cb);
  }
  dispatch(ev) { for (const cb of this._listeners.get(ev.type) ?? []) cb(ev); }
  key(key) { this.dispatch(new FakeEvent('keydown', { key })); }
}

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
}

const flush = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 6; i += 1) await flush(); }

// ─── Fake Web Audio (for the real GuidancePlayer) ───────────────────────────

function makePlayer() {
  const param = () => ({
    value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {},
  });
  const ctx = {
    currentTime: 0,
    destination: {},
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
    createStereoPanner: () => ({ pan: param(), connect() {} }),
    createGain: () => ({ gain: param(), connect() {} }),
    createOscillator: () => ({ frequency: { value: 0 }, connect() {}, start() {}, stop() {} }),
  };
  return new GuidancePlayer({
    createContext: () => ctx,
    vibrate() {},
    setTimeout: (fn, ms) => ({ fn, ms, unref() {} }),
    clearTimeout() {},
  });
}

// ─── Rig ────────────────────────────────────────────────────────────────────

const LEFT = { x: 0.05, y: 0.3, w: 0.2, h: 0.3 }; // area 0.06: no size cue in the message
const CENTRED = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };

/**
 * @param {{ speakOn?: boolean, guidanceOn?: boolean }} [opts] the user's
 *   settings at page load
 */
async function makeRig({ speakOn = true, guidanceOn = true } = {}) {
  const doc = new FakeDocument();
  const store = new FakeStorage();
  if (!speakOn) store.setItem('speakEnabled', 'false');
  ui._setDocument(doc);
  ui._setSessionStorage(store);
  doc.getElementById('guidance-toggle').checked = guidanceOn;

  const layer = doc.getElementById('lights-out-layer');
  const dark = () => layer.getAttribute('data-on') === 'true';

  // Everything script does to the layer: which attributes, which values.
  const layerWrites = [];
  const layerValues = [];
  const setAttr = layer.setAttribute.bind(layer);
  layer.setAttribute = (n, v) => {
    layerWrites.push(n);
    if (n === 'data-on') layerValues.push(String(v));
    setAttr(n, v);
  };

  // Every text written to the live region, with the layer state at that moment.
  const region = doc.getElementById('result-region');
  const regionLog = [];
  let regionText = '';
  Object.defineProperty(region, 'textContent', {
    get: () => regionText,
    set: (v) => { regionText = String(v); regionLog.push({ text: regionText, dark: dark() }); },
  });

  const eventTarget = new EventTarget();
  const timers = [];
  let pictureAt = 0;
  const spoken = [];
  const log = { camInit: 0, camStop: 0, micInit: 0, setEnabled: [] };

  const speak = {
    enabled: true,
    speaking: false,
    speak(text) { if (speak.enabled) spoken.push({ text, dark: dark() }); },
    setEnabled(on) { speak.enabled = Boolean(on); log.setEnabled.push(Boolean(on)); },
    isSpeaking: () => speak.speaking,
    cancel() {},
    getVoiceName: () => 'Test voice',
  };

  const hear = {
    script: [],
    calls: 0,
    push(text) { hear.script.push(text); },
    async listenOnce() {
      hear.calls += 1;
      const next = hear.script.shift();
      if (next === undefined) return new Promise(() => {}); // hangs until stop
      return { text: next, startMs: 0, endMs: 1 };
    },
  };

  const fakeSet = (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; };
  const fakeClear = (t) => { if (t) t.cleared = true; };

  const app = await createApp({
    boot: async () => ({ capabilities: { gpuReady: false } }),
    camera: {
      async init() { log.camInit += 1; },
      start() {},
      stop() { log.camStop += 1; },
      facesUser: () => false,
    },
    mic: { async init() { log.micInit += 1; }, stop() { return Promise.resolve(); } },
    hear,
    speak,
    counterPanel: { start() {} },
    ui,
    search: (cfg) => realSearch({
      // Every see() is a new picture 500 ms later, and one is enough for a side.
      ...cfg, now: () => (pictureAt += 500), stableFrames: 1, setTimeout: fakeSet, clearTimeout: fakeClear }),
    guidancePlayer: makePlayer(),
    document: doc,
    eventTarget,
    cameraConfig: { eventTarget },
    micConfig: { eventTarget },
    setTimeout: fakeSet,
    clearTimeout: fakeClear,
  });

  const detection = (box) => ({
    label: 'cup', score: 0.9, side: box === CENTRED ? 'center' : 'left', box,
  });

  return {
    app, doc, store, layer, speak, hear, log, timers, region, regionLog, layerValues, layerWrites,
    find: doc.getElementById('find-btn'),
    lightsBtn: doc.getElementById('lights-out-btn'),
    stopBtn: doc.getElementById('stop-btn'),
    extraBtn: doc.getElementById('extra-btn'),
    speakToggle: doc.getElementById('speak-toggle'),
    guidanceToggle: doc.getElementById('guidance-toggle'),
    dark,
    texts: () => spoken.map((s) => s.text),
    spoken,
    /** A frame in which the cup is at `box`. */
    see: (box) => eventTarget.dispatchEvent(
      new CustomEvent('see:result', { detail: { detections: [detection(box)] } }),
    ),
    seeError: () => eventTarget.dispatchEvent(
      new CustomEvent('see:error', { detail: { code: 'frames-failing' } }),
    ),
    /** The search timer (60 s) of the running search, or undefined. */
    searchTimer: () => timers.find((t) => t.ms === 60000 && !t.cleared && !t.fired),
    /** Start Lights Out by a click and let the listen finish with "find my cup". */
    async startLightsOut() {
      hear.push('find my cup');
      this.lightsBtn.click();
      await settle();
    },
  };
}

afterEach(() => ui._reset());

/**
 * Make the speech stub report "still speaking" until gate.release() (the kit
 * method whenIdle(), REQ-FV-64). One promise for every caller, so a release
 * lets all waiters go.
 */
function holdSpeech(r) {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  r.speak.whenIdle = () => promise;
  r.speak.pendingChars = () => 80;
  return { release: () => release() };
}

/** Fire the 300 ms pauses after the end of speech until none is left. */
async function firePauses(r) {
  for (let i = 0; i < 4; i += 1) {
    await settle();
    for (const t of r.timers.filter((x) => x.ms === 300 && !x.cleared && !x.fired)) {
      t.fired = true;
      t.fn();
    }
  }
  await settle();
}

// ─── Pure model (lights-out.js) ─────────────────────────────────────────────

describe('lights-out.js: the model', () => {
  const eventArb = fc.constantFrom(...LIGHTS_EVENTS);

  it('exports the events of the spec', () => {
    assert.deepEqual([...LIGHTS_EVENTS], ['start', 'detection', 'centred', 'timeout', 'escape', 'button', 'error']);
    assert.deepEqual([...ENDING_EVENTS], ['centred', 'timeout', 'escape', 'button', 'error']);
  });

  it('P-FV-LO-1: shown only between a start and the first ending event, never after one', () => {
    fc.assert(fc.property(fc.array(eventArb, { maxLength: 40 }), (events) => {
      let state = initialLightsState();
      let startSinceEnding = false; // a start came after the last ending event
      for (const event of events) {
        const before = state;
        state = reduceLights(state, event);
        if (event === 'start') startSinceEnding = true;
        if (ENDING_EVENTS.includes(event)) {
          startSinceEnding = false;
          assert.equal(state.shown, false, `${event} removes the layer`);
        }
        if (state.shown) {
          assert.ok(startSinceEnding, 'shown only after a start with no ending event since');
          assert.equal(state.running, true);
        }
        if (event === 'detection') assert.deepEqual(state, before, 'a detection changes nothing');
        if (!before.shown && state.shown) {
          assert.equal(event, 'start', 'only a start shows the layer');
          assert.equal(before.running, false, 'a start while the search runs is ignored');
        }
      }
    }), { numRuns: 300 });
  });

  it('timeout, escape and error end the search; centred and button leave it running', () => {
    for (const event of ['timeout', 'escape', 'error']) {
      assert.deepEqual(reduceLights({ shown: true, running: true }, event), { shown: false, running: false });
    }
    for (const event of ['centred', 'button']) {
      assert.deepEqual(reduceLights({ shown: true, running: true }, event), { shown: false, running: true });
    }
    // A second start only works after the search has ended.
    let s = reduceLights(initialLightsState(), 'start');
    s = reduceLights(s, 'centred');
    assert.deepEqual(reduceLights(s, 'start'), { shown: false, running: true });
    s = reduceLights(s, 'escape');
    assert.deepEqual(reduceLights(s, 'start'), { shown: true, running: true });
  });

  it('reduceLights does not change its input', () => {
    const s = Object.freeze({ shown: true, running: true });
    for (const e of LIGHTS_EVENTS) assert.doesNotThrow(() => reduceLights(s, e));
  });

  it('planLightsSettings: both on when either is off, the user values otherwise', () => {
    for (const speak of [true, false]) {
      for (const guidance of [true, false]) {
        const user = { speak, guidance };
        const plan = planLightsSettings(user);
        assert.deepEqual(user, { speak, guidance }, 'input unchanged');
        assert.deepEqual(plan.effective, { speak: true, guidance: true });
        assert.equal(plan.overridden, !(speak && guidance));
      }
    }
  });
});

// ─── The page: index.html and styles.css ────────────────────────────────────

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'source', 'track', 'wbr']);

function parseAttrs(rawTag) {
  const attrs = {};
  const body = rawTag.replace(/^<\/?[a-zA-Z][^\s>/]*/i, '').replace(/\/?>$/, '');
  const re = /([^\s=]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+))?/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] !== undefined ? (m[4] ?? m[3] ?? m[2]) : '';
  }
  return attrs;
}

/** Small parser with the element methods ui.js needs, as in the a11y test. */
function parseHtml(source) {
  const decorate = (node) => {
    node.setAttribute = (n, v) => { node.attrs[n] = String(v); };
    node.getAttribute = (n) => (n in node.attrs ? node.attrs[n] : null);
    node.removeAttribute = (n) => { delete node.attrs[n]; };
    node.hasAttribute = (n) => n in node.attrs;
    node.addEventListener = () => {};
    node.focus = () => {};
    return node;
  };
  const root = decorate({ tag: '#document', attrs: {}, children: [], parent: null, text: '' });
  const stack = [root];
  const tagRe = /<(!doctype|!--[\s\S]*?--|\/?[a-zA-Z][^\s>/]*)[^>]*>/gi;
  let cursor = 0;
  let m;
  while ((m = tagRe.exec(source)) !== null) {
    const between = source.slice(cursor, m.index).trim();
    const top = stack[stack.length - 1];
    if (between) top.children.push(decorate({ tag: '#text', attrs: {}, children: [], parent: top, text: between }));
    cursor = m.index + m[0].length;
    const raw = m[0];
    if (raw.startsWith('<!')) continue;
    const tag = raw.replace(/^<\/?/, '').replace(/\/?>$/, '').trim().split(/\s/)[0].toLowerCase();
    if (raw.startsWith('</')) {
      const idx = stack.findIndex((n, i) => i > 0 && n.tag === tag);
      if (idx > 0) stack.length = idx;
      continue;
    }
    const node = decorate({ tag, attrs: parseAttrs(raw), children: [], parent: top, text: '' });
    top.children.push(node);
    if (!VOID.has(tag) && !raw.endsWith('/>')) stack.push(node);
  }
  return root;
}

const walk = (node, out = []) => { out.push(node); node.children.forEach((c) => walk(c, out)); return out; };
const textOf = (n) => (n.tag === '#text' ? n.text : n.children.map(textOf).join(' '));
const elementsOf = (n) => n.children.filter((c) => c.tag !== '#text');
const selfAndAncestors = (n) => {
  const chain = [];
  for (let a = n; a && a.tag !== '#document'; a = a.parent) chain.push(a);
  return chain;
};

function makePageDocument() {
  const root = parseHtml(read('index.html'));
  return { root, getElementById: (id) => walk(root).find((n) => n.attrs.id === id) ?? null };
}

describe('index.html: the Lights Out controls and layer (AC-FV-65, AC-FV-67)', () => {
  const page = makePageDocument();
  const byId = (id) => page.getElementById(id);

  it('Lights Out and Stop are native buttons right after Find, named "Lights Out" and "Stop"', () => {
    const siblings = elementsOf(byId('find-btn').parent);
    const at = siblings.indexOf(byId('find-btn'));
    assert.equal(siblings[at + 1], byId('lights-out-btn'), 'Lights Out is next to Find');
    assert.equal(siblings[at + 2], byId('stop-btn'));
    for (const id of ['lights-out-btn', 'stop-btn']) {
      assert.equal(byId(id).tag, 'button');
      assert.equal(byId(id).attrs.type, 'button');
      assert.equal(byId(id).attrs.tabindex, undefined, `${id} uses the native Tab order`);
    }
    assert.equal(norm(textOf(byId('lights-out-btn'))), 'Lights Out');
    assert.equal(norm(textOf(byId('stop-btn'))), 'Stop');
    assert.ok('disabled' in byId('stop-btn').attrs, 'Stop starts disabled');
    assert.equal('disabled' in byId('lights-out-btn').attrs, false);
  });

  it('the visible text "Lights Out: search with the screen off" describes the button', () => {
    const hint = byId(byId('lights-out-btn').attrs['aria-describedby']);
    assert.ok(hint, 'aria-describedby points to an element');
    assert.ok(norm(textOf(hint)).startsWith('Lights Out: search with the screen off'));
    assert.equal(selfAndAncestors(hint).some((n) => 'hidden' in n.attrs), false);
  });

  it('the layer is aria-hidden, has no tabindex, no content, and wraps nothing', () => {
    const layer = byId('lights-out-layer');
    assert.equal(layer.attrs['aria-hidden'], 'true');
    assert.equal(layer.attrs.tabindex, undefined);
    assert.equal(layer.attrs['data-on'], 'false');
    assert.equal(layer.children.length, 0);
    assert.equal(layer.attrs.role, undefined);
    for (const n of walk(page.root)) {
      assert.ok(!selfAndAncestors(n).slice(1).includes(layer), 'the layer is nobody\'s ancestor');
    }
    // A sibling of header, main and the counter panel, last before the script.
    const body = elementsOf(walk(page.root).find((n) => n.tag === 'body'));
    assert.deepEqual(body.slice(-2).map((n) => n.tag), ['div', 'script']);
    assert.equal(body.at(-2), layer);
    assert.ok(body.some((n) => n.tag === 'header') && body.some((n) => n.tag === 'main'));
  });

  it('the safety text is not inside the layer and has no hiding attribute', () => {
    const safety = byId('safety-text');
    assert.ok(safety);
    for (const a of selfAndAncestors(safety)) {
      assert.notEqual(a.attrs['aria-hidden'], 'true');
      assert.equal('inert' in a.attrs, false);
    }
  });
});

describe('styles.css: the layer (AC-FV-67, AC-FV-71)', () => {
  const css = read('styles.css');

  it('is fixed, full-viewport and black, and takes no pointer events', () => {
    const rule = /#lights-out-layer\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(rule, /position:\s*fixed/);
    assert.match(rule, /inset:\s*0/);
    assert.match(rule, /background:\s*#000/);
    assert.match(rule, /pointer-events:\s*none/);
    assert.doesNotMatch(rule, /safety/);
  });

  it('fades for at most 300 ms, and not at all with prefers-reduced-motion', () => {
    const layerCss = [...css.matchAll(/#lights-out-layer[^{]*\{([^}]*)\}/g)].map((m) => m[1]).join('\n');
    const durations = [...layerCss.matchAll(/(\d+(?:\.\d+)?)(ms|s)\b/g)]
      .map((m) => (m[2] === 's' ? Number(m[1]) * 1000 : Number(m[1])));
    assert.ok(durations.some((d) => d > 0), 'there is a fade');
    for (const d of durations) assert.ok(d <= 300, `${d} ms is at most 300 ms`);

    const media = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\})\s*\}/.exec(css)?.[1] ?? '';
    assert.match(media, /#lights-out-layer/);
    assert.match(media, /transition:\s*none/);
  });

  it('gives every button a visible focus ring', () => {
    assert.match(css, /button:focus-visible\s*\{[^}]*outline:\s*3px solid/);
  });

  it('never hides the safety text', () => {
    for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!sel.includes('safety-text')) continue;
      assert.doesNotMatch(body, /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0\b/);
    }
  });
});

// ─── P-FV-LO-3 on the real page and ui.js ───────────────────────────────────

describe('P-FV-LO-3: while the layer is shown, the live region and the controls stay available', () => {
  const PHASES = ['loading', 'ready', 'listening', 'confirming', 'searching', 'error'];
  const CONTROLS = ['result-region', 'find-btn', 'lights-out-btn', 'stop-btn'];

  it('not aria-hidden and not inert, nor any ancestor, in every phase with the layer on or off', () => {
    fc.assert(fc.property(
      fc.array(fc.tuple(fc.constantFrom(...PHASES), fc.boolean()), { minLength: 1, maxLength: 12 }),
      (steps) => {
        const d = makePageDocument();
        ui._setDocument(d);
        for (const [phase, on] of steps) {
          ui.applyUpdate({ phase });
          ui.setLightsOutLayer(on);
        }
        const [, on] = steps.at(-1);
        const layer = d.getElementById('lights-out-layer');
        assert.equal(layer.getAttribute('data-on'), String(on));
        assert.equal(ui.isLightsOutLayerShown(), on);
        for (const id of CONTROLS) {
          for (const a of selfAndAncestors(d.getElementById(id))) {
            assert.notEqual(a.attrs['aria-hidden'], 'true', `${id}: ${a.tag} is not aria-hidden`);
            assert.equal('inert' in a.attrs, false, `${id}: ${a.tag} is not inert`);
          }
        }
        // Showing and hiding changes data-on only.
        assert.equal(layer.attrs['aria-hidden'], 'true');
        assert.equal(layer.attrs.tabindex, undefined);
        assert.equal(layer.children.length, 0);
        ui._reset();
      },
    ), { numRuns: 100 });
  });

  it('the live region stays assertive and is not a descendant of the layer', () => {
    const d = makePageDocument();
    const region = d.getElementById('result-region');
    assert.equal(region.attrs['aria-live'], 'assertive');
    assert.ok(!selfAndAncestors(region).includes(d.getElementById('lights-out-layer')));
  });

  it('Stop is enabled exactly while a cycle listens, confirms or searches; Lights Out is disabled with Find', () => {
    for (const phase of PHASES) {
      const d = makePageDocument();
      ui._setDocument(d);
      ui.applyUpdate({ phase });
      const running = ['listening', 'confirming', 'searching'].includes(phase);
      assert.equal(d.getElementById('stop-btn').hasAttribute('disabled'), !running, phase);
      assert.equal(
        d.getElementById('lights-out-btn').hasAttribute('disabled'),
        d.getElementById('find-btn').hasAttribute('disabled'),
        phase,
      );
      ui._reset();
    }
  });
});

// ─── The real path through main.js ──────────────────────────────────────────

describe('starting Lights Out (REQ-FV-55, REQ-FV-57, AC-FV-66)', () => {
  it('speaks the sentence first, shows the layer after it, then asks like Find', async () => {
    const r = await makeRig();
    r.hear.push('find my cup');
    r.lightsBtn.keyDown('Enter');
    await settle();

    assert.equal(MESSAGES.lightsOut, 'Lights out. Listen for the sound and the directions. Press Escape to stop.');
    assert.deepEqual(r.texts().slice(0, 2), [MESSAGES.lightsOut, MESSAGES.prompt]);
    assert.equal(r.spoken[0].dark, false, 'the sentence is spoken with the screen still on');
    assert.equal(r.spoken[1].dark, true, 'the prompt comes with the screen dark');
    assert.deepEqual(r.layerValues, ['true']);
    assert.equal(r.app.state.phase, 'searching');
    assert.ok(r.texts().includes('Looking for cup.'));
    assert.equal(r.texts().includes(MESSAGES.lightsSettings), false, 'nothing was overridden');
    assert.equal(r.app.cycles(), 1);
  });

  it('Space and a click start it too, once', async () => {
    for (const how of ['space', 'click']) {
      const r = await makeRig();
      r.hear.push('find my cup');
      if (how === 'space') { r.lightsBtn.keyDown(' '); r.lightsBtn.keyUp(' '); } else r.lightsBtn.click();
      await settle();
      assert.equal(r.app.cycles(), 1, how);
      assert.equal(r.dark(), true, how);
      ui._reset();
    }
  });

  it('the sentence is written to the live region; nothing is shown dark before it was spoken', async () => {
    const r = await makeRig();
    r.hear.push('find my cup');
    r.lightsBtn.click();
    await settle();
    const first = r.regionLog.find((e) => e.text === MESSAGES.lightsOut);
    assert.ok(first);
    assert.equal(first.dark, false);
  });

  it('while the sentence is still being spoken the layer is not shown yet', async () => {
    const r = await makeRig();
    const gate = holdSpeech(r);
    r.lightsBtn.click();
    await settle();
    assert.equal(r.dark(), false, 'still speaking');
    assert.equal(r.app.state.phase, 'listening');
    gate.release();
    await firePauses(r);
    assert.equal(r.dark(), true, 'shown after the end of speech and the pause');
  });

  it('Escape while the sentence is being spoken: the layer is never shown, settings are back', async () => {
    const r = await makeRig({ speakOn: false });
    const gate = holdSpeech(r);
    r.lightsBtn.click();
    await settle();
    r.doc.key('Escape');
    gate.release();
    await firePauses(r);
    assert.deepEqual(r.layerValues, [], 'the layer was never shown');
    assert.equal(r.app.state.phase, 'ready');
    assert.equal(r.app.state.speakEnabled, false);
    assert.equal(r.speak.enabled, false);
  });

  it('Find is unchanged: no layer, no Lights Out text, no override', async () => {
    const r = await makeRig({ speakOn: false });
    r.hear.push('find my cup');
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.app.state.phase, 'searching');
    assert.deepEqual(r.layerValues, []);
    assert.equal(r.app.state.speakEnabled, false);
    assert.equal(r.speak.enabled, false);
    assert.deepEqual(r.texts(), []);
  });

  it('Find with a centred target says "Right in front of you." and never "Lights on."', async () => {
    const r = await makeRig();
    r.hear.push('find my cup');
    r.find.keyDown('Enter');
    await settle();
    r.see(CENTRED);
    assert.ok(r.texts().includes(MESSAGES.centred));
    assert.equal(r.texts().includes(MESSAGES.lightsOn), false);
    assert.deepEqual(r.layerValues, []);
  });

  it('is ignored while a cycle runs (Lights Out is disabled)', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    assert.equal(r.lightsBtn.hasAttribute('disabled'), true);
    r.lightsBtn.click();
    await settle();
    assert.equal(r.app.cycles(), 1);
  });
});

describe('the layer stays visual (REQ-FV-56, AC-FV-67)', () => {
  it('showing and hiding change data-on only; aria-hidden stays; the page stays usable', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    assert.equal(r.dark(), true);
    r.doc.key('Escape');
    assert.equal(r.dark(), false);
    assert.deepEqual([...new Set(r.layerWrites)], ['data-on']);
    assert.equal(r.layer.getAttribute('aria-hidden'), 'true');
    assert.equal(r.layer.hasAttribute('tabindex'), false);
    assert.equal(r.layer.children.length, 0);
  });

  it('while dark, the live region is written and the controls keep their state', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    assert.equal(r.dark(), true);
    r.see(LEFT);
    assert.equal(r.region.textContent, 'Cup, to your left.');
    assert.equal(r.regionLog.at(-1).dark, true, 'written while dark');
    assert.equal(r.stopBtn.hasAttribute('disabled'), false, 'Stop is usable');
    assert.equal(r.find.hasAttribute('disabled'), true);
    for (const el of [r.region, r.find, r.lightsBtn, r.stopBtn]) {
      assert.equal(el.getAttribute('aria-hidden'), null);
      assert.equal(el.hasAttribute('inert'), false);
    }
  });
});

describe('the screen comes back (REQ-FV-58, REQ-FV-59, AC-FV-68, AC-FV-69)', () => {
  it('centred: layer removed after "Right in front of you.", then "Lights on."; the search goes on', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    r.see(LEFT);
    assert.equal(r.dark(), true, 'a detection alone does not end it');
    r.see(CENTRED);

    const t = r.texts();
    assert.deepEqual(t.slice(-2), [MESSAGES.centred, MESSAGES.lightsOn]);
    assert.equal(MESSAGES.lightsOn, 'Lights on.');
    assert.equal(r.spoken.at(-2).dark, true, 'the final message is said with the screen dark');
    assert.equal(r.spoken.at(-1).dark, false, '"Lights on." with the screen back');
    assert.equal(r.dark(), false);
    assert.equal(r.region.textContent, MESSAGES.lightsOn);
    assert.equal(r.app.state.phase, 'searching', 'the search itself goes on');
  });

  it('"Lights on." is said once', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    r.see(CENTRED);
    r.see(CENTRED);
    r.see(LEFT);
    r.see(CENTRED);
    assert.equal(r.texts().filter((x) => x === MESSAGES.lightsOn).length, 1);
  });

  it('timeout: the layer is removed, the timeout message is shown, no "Lights on."', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    const timer = r.searchTimer();
    assert.ok(timer, 'the 60 s search timer runs');
    timer.fired = true;
    timer.fn();
    assert.equal(r.dark(), false);
    assert.equal(r.app.state.phase, 'ready');
    assert.equal(r.region.textContent, 'I could not see it yet. Try turning slowly.');
    assert.equal(r.regionLog.at(-1).dark, false, 'the message appears with the screen on');
    assert.equal(r.texts().includes(MESSAGES.lightsOn), false);
  });

  it('Escape: one press ends the search and the layer', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    r.doc.key('Escape');
    assert.equal(r.dark(), false);
    assert.equal(r.app.state.phase, 'ready');
    assert.equal(r.region.textContent, MESSAGES.stopped);
    assert.equal(r.app.state.lastError, null);
    assert.equal(r.texts().includes(MESSAGES.lightsOn), false);
    // The search is really over: a later frame is not reported.
    r.see(LEFT);
    assert.equal(r.region.textContent, MESSAGES.stopped);
  });

  it('the Stop button does the same as Escape, with a click and with Enter', async () => {
    for (const how of ['click', 'enter']) {
      const r = await makeRig();
      await r.startLightsOut();
      assert.equal(r.stopBtn.hasAttribute('disabled'), false);
      if (how === 'click') r.stopBtn.click(); else r.stopBtn.keyDown('Enter');
      assert.equal(r.dark(), false, how);
      assert.equal(r.app.state.phase, 'ready', how);
      assert.equal(r.region.textContent, MESSAGES.stopped, how);
      assert.equal(r.stopBtn.hasAttribute('disabled'), true, how);
      ui._reset();
    }
  });

  it('any other button removes the layer only; the search goes on', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    r.extraBtn.click();
    assert.equal(r.dark(), false);
    assert.equal(r.app.state.phase, 'searching');
    assert.equal(r.texts().includes(MESSAGES.lightsOn), false);
    r.see(CENTRED);
    assert.equal(r.dark(), false);
    assert.equal(r.texts().includes(MESSAGES.lightsOn), false, 'the layer was already gone');
  });

  it('a button pressed before the layer is shown does not remove it later', async () => {
    const r = await makeRig();
    r.hear.push('find my cup');
    r.lightsBtn.click(); // the click that started it also reaches the document
    await settle();
    assert.equal(r.dark(), true);
  });

  it('an error: the layer is removed before the message is shown', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    r.seeError();
    assert.equal(r.dark(), false);
    assert.equal(r.region.textContent, MESSAGES.framesFailing);
    assert.equal(r.regionLog.at(-1).dark, false, 'the error text appears with the screen on');
    assert.equal(r.app.state.phase, 'ready');
    assert.equal(r.find.hasAttribute('disabled'), false);
  });

  it('a camera error while starting ends it too', async () => {
    const r = await makeRig();
    r.hear.push('find my cup');
    // The error comes through the app's error handler, as camera.js reports it.
    r.lightsBtn.click();
    await settle();
    assert.equal(r.dark(), true);
    r.app.handleError({ code: 'camera-denied' });
    assert.equal(r.dark(), false);
    assert.equal(r.region.textContent, 'Camera access was denied. Please allow camera access and reload the page.');
  });

  it('"I heard nothing. …" (two empty listens) also brings the screen back', async () => {
    const r = await makeRig();
    r.hear.push(''); // first listen: nothing heard
    r.hear.push(''); // the automatic retry: nothing heard again (push takes one text)
    r.lightsBtn.click();
    await settle();
    assert.equal(r.app.state.phase, 'ready');
    assert.equal(r.region.textContent, MESSAGES.heardNothing);
    assert.equal(r.dark(), false);
  });

  it('a second Lights Out search works after any ending', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    r.doc.key('Escape');
    await r.startLightsOut();
    assert.equal(r.dark(), true);
    assert.deepEqual(r.layerValues, ['true', 'false', 'true']);
  });
});

describe('P-FV-LO-1 through main.js', () => {
  const TARGETS = { left: LEFT, centred: CENTRED };

  /** Make the event happen the way a user or the device does. Returns false when it cannot happen now. */
  async function perform(r, event) {
    const phase = r.app.state.phase;
    switch (event) {
      case 'start':
        if (phase !== 'ready') return false;
        r.hear.push('find my cup');
        r.lightsBtn.click();
        break;
      case 'detection':
        if (phase !== 'searching') return false;
        r.see(TARGETS.left);
        break;
      case 'centred':
        if (phase !== 'searching') return false;
        r.see(TARGETS.centred);
        break;
      case 'timeout': {
        const t = r.searchTimer(); // gone once the target was found
        if (!t) return false;
        t.fired = true;
        t.fn();
        break;
      }
      case 'escape':
        r.doc.key('Escape');
        break;
      case 'button':
        r.extraBtn.click();
        break;
      case 'error':
        if (phase !== 'searching') return false;
        r.seeError();
        break;
      default:
        throw new Error(event);
    }
    await settle();
    return true;
  }

  it('the layer follows the model for every event sequence, and is never shown after an ending event', async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.constantFrom(...LIGHTS_EVENTS), { maxLength: 10 }),
      async (events) => {
        const r = await makeRig();
        let model = initialLightsState();
        let endedSinceStart = false;
        for (const event of events) {
          if (!(await perform(r, event))) continue;
          model = reduceLights(model, event);
          if (event === 'start') endedSinceStart = false;
          if (ENDING_EVENTS.includes(event)) endedSinceStart = true;

          assert.equal(r.dark(), model.shown, `layer after ${event}`);
          assert.equal(model.running, r.app.state.phase !== 'ready', `search running after ${event}`);
          if (endedSinceStart) assert.equal(r.dark(), false, 'never shown after an ending event');
        }
        ui._reset();
      },
    ), { numRuns: 40 });
  });
});

describe('settings during and after a Lights Out search (REQ-FV-57, AC-FV-70, P-FV-LO-2)', () => {
  it('both on: nothing is overridden and no note is spoken', async () => {
    const r = await makeRig();
    await r.startLightsOut();
    assert.equal(r.texts().includes(MESSAGES.lightsSettings), false);
    assert.deepEqual(r.log.setEnabled, [true], 'only the boot call');
  });

  it('speech off: speech and sound are on for the search, the note comes before the sentence', async () => {
    const r = await makeRig({ speakOn: false });
    assert.equal(r.speak.enabled, false);
    await r.startLightsOut();
    assert.equal(MESSAGES.lightsSettings, 'Speech and guiding sound are on for this search.');
    assert.deepEqual(r.texts().slice(0, 3), [MESSAGES.lightsSettings, MESSAGES.lightsOut, MESSAGES.prompt]);
    assert.equal(r.app.state.speakEnabled, true);
    assert.equal(r.app.state.guidanceEnabled, true);
    assert.equal(r.speak.enabled, true);
    // The checkboxes and the stored value belong to the user.
    assert.equal(r.speakToggle.checked, false);
    assert.equal(r.store.getItem('speakEnabled'), 'false');
  });

  it('guiding sound off: both are on for the search and the centred object brings the screen back', async () => {
    const r = await makeRig({ guidanceOn: false });
    await r.startLightsOut();
    assert.ok(r.texts().includes(MESSAGES.lightsSettings));
    assert.equal(r.app.state.guidanceEnabled, true);
    assert.equal(r.guidanceToggle.checked, false);
    r.see(CENTRED);
    assert.equal(r.dark(), false);
    assert.equal(r.texts().at(-1), MESSAGES.lightsOn);
  });

  it('P-FV-LO-2: the settings after the search equal the settings before, for every combination and every ending', async () => {
    const endings = {
      centred: (r) => r.see(CENTRED),
      timeout: (r) => { const t = r.searchTimer(); t.fired = true; t.fn(); },
      escape: (r) => r.doc.key('Escape'),
      button: (r) => r.extraBtn.click(),
      error: (r) => r.seeError(),
    };
    await fc.assert(fc.asyncProperty(
      fc.boolean(), fc.boolean(), fc.constantFrom(...Object.keys(endings)),
      async (speakOn, guidanceOn, ending) => {
        const r = await makeRig({ speakOn, guidanceOn });
        const stored = r.store.getItem('speakEnabled');
        const overridden = !(speakOn && guidanceOn);

        await r.startLightsOut();
        assert.equal(r.dark(), true);
        assert.equal(r.app.state.speakEnabled, true, 'speech on during the search');
        assert.equal(r.app.state.guidanceEnabled, true, 'sound on during the search');
        assert.equal(r.speak.enabled, true);
        assert.equal(r.texts().includes(MESSAGES.lightsSettings), overridden);

        endings[ending](r);
        await settle();
        r.doc.key('Escape'); // centred and button leave the search running; end it
        await settle();

        assert.equal(r.app.state.phase, 'ready');
        assert.equal(r.app.state.speakEnabled, speakOn);
        assert.equal(r.app.state.guidanceEnabled, guidanceOn);
        assert.equal(r.speak.enabled, speakOn, 'speech output restored');
        assert.equal(r.log.setEnabled.at(-1), speakOn);
        assert.equal(r.speakToggle.checked, speakOn);
        assert.equal(r.guidanceToggle.checked, guidanceOn);
        assert.equal(r.store.getItem('speakEnabled'), stored, 'nothing stored');
        assert.equal(r.dark(), false);
        ui._reset();
      },
    ), { numRuns: 60 });
  });

  it('the last message of a search is still spoken when speech was off before', async () => {
    const r = await makeRig({ speakOn: false });
    await r.startLightsOut();
    r.doc.key('Escape');
    assert.equal(r.texts().at(-1), MESSAGES.stopped);
    await settle();
    assert.equal(r.speak.enabled, false);
  });

  it('a checkbox changed during the search is the value that comes back', async () => {
    const r = await makeRig({ speakOn: false, guidanceOn: true });
    await r.startLightsOut();
    r.speakToggle.checked = true;
    r.speakToggle.change();
    r.guidanceToggle.checked = false;
    r.guidanceToggle.change();
    r.doc.key('Escape');
    await settle();
    assert.equal(r.app.state.speakEnabled, true);
    assert.equal(r.app.state.guidanceEnabled, false);
    assert.equal(r.speak.enabled, true);
    assert.equal(r.store.getItem('speakEnabled'), 'true');
  });

  it('the next Find after a Lights Out search runs with the user\'s settings', async () => {
    const r = await makeRig({ speakOn: false });
    await r.startLightsOut();
    r.doc.key('Escape');
    await settle();
    const before = r.texts().length;
    r.hear.push('find my cup');
    r.find.keyDown('Enter');
    await settle();
    assert.equal(r.texts().length, before, 'nothing spoken: speech is off again');
    assert.deepEqual(r.layerValues, ['true', 'false'], 'no layer for Find');
  });
});

// ─── Offline, wording, no network ───────────────────────────────────────────

describe('shell, wording and privacy (REQ-FV-60, AC-FV-72)', () => {
  it('lights-out.js is in the shell manifest and the versions were raised together', () => {
    const manifest = JSON.parse(read('shell-manifest.json'));
    assert.ok(manifest.shellUrls.includes('./lights-out.js'));
    assert.equal(OFFLINE_VERSION, manifest.version);
    assert.ok(Number(manifest.version) >= 8, 'raised from 7');
  });

  it('no app file presents the mode as imitating another person\'s experience', () => {
    for (const name of ['index.html', 'styles.css', 'lights-out.js', 'main.js', 'ui.js']) {
      assert.doesNotMatch(read(name), /simulat|pretend|\bimitat/i, name);
    }
  });

  it('the page and the module add no URL and no network call', () => {
    for (const name of ['lights-out.js', 'index.html']) {
      assert.deepEqual(read(name).match(/https?:\/\/[^\s"'<>)]+/g) ?? [], [], name);
    }
    assert.doesNotMatch(read('lights-out.js'), /fetch\s*\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|import\s/);
  });

  it('the UI wording is "Lights Out: search with the screen off"', () => {
    assert.ok(norm(read('index.html')).includes('Lights Out: search with the screen off'));
  });

  it('the product wording is in the spec', () => {
    const spec = readFileSync(path.join(ROOT, '.kiro', 'specs', 'find-by-voice', 'requirements.md'), 'utf8');
    assert.ok(spec.includes('Lights Out: search with the screen off'));
    assert.ok(spec.includes('the app never needed the screen'));
  });
});
