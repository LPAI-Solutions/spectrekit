/**
 * tests/find-by-voice-a11y.test.js
 *
 * Task 7 — accessibility checks that run in Node (no axe-core, no browser).
 *
 *   1. Static checks on index.html: language, title, one h1, unique ids,
 *      every interactive element has an accessible name, no positive
 *      tabindex, interactive elements are not aria-hidden.
 *   2. Tab sequence: the real index.html is parsed, the real ui.js
 *      applyUpdate mutates it, and the Tab order is computed for every
 *      phase.
 *
 * Not covered here (team step in the browser check, see tasks.md task 7):
 * the axe-core audit, the browser's computed accessibility tree, and
 * colour contrast.
 * → REQ-FV-37, REQ-FV-39, AC-FV-37, AC-FV-38
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fc from 'fast-check';

import * as ui from '../apps/find-by-voice/ui.js';

const HTML_PATH = join(
  dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'find-by-voice', 'index.html',
);
const html = readFileSync(HTML_PATH, 'utf8');

// ─── Minimal HTML parser with just enough DOM for ui.js ──────────────────────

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

function decorate(node) {
  node.setAttribute = (n, v) => { node.attrs[n] = String(v); };
  node.getAttribute = (n) => (n in node.attrs ? node.attrs[n] : null);
  node.removeAttribute = (n) => { delete node.attrs[n]; };
  node.hasAttribute = (n) => n in node.attrs;
  node.addEventListener = () => {};
  node.focus = () => {};
  return node;
}

function parseHtml(source) {
  const root = decorate({ tag: '#document', attrs: {}, children: [], parent: null, text: '' });
  const stack = [root];
  const tagRe = /<(!doctype|!--[\s\S]*?--|\/?[a-zA-Z][^\s>/]*)[^>]*>/gi;
  let cursor = 0;
  let m;
  while ((m = tagRe.exec(source)) !== null) {
    const between = source.slice(cursor, m.index).trim();
    const top = stack[stack.length - 1];
    if (between) {
      top.children.push(decorate({ tag: '#text', attrs: {}, children: [], parent: top, text: between }));
    }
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

function walk(node, out = []) {
  out.push(node);
  for (const c of node.children) walk(c, out);
  return out;
}

function makeDocument() {
  const root = parseHtml(html);
  return {
    root,
    getElementById: (id) => walk(root).find((n) => n.attrs.id === id) ?? null,
  };
}

// ─── Accessibility helpers ───────────────────────────────────────────────────

const norm = (s) => s.replace(/\s+/g, ' ').trim();

function text(node) {
  return node.tag === '#text' ? node.text : node.children.map(text).join(' ');
}

function isHidden(node) {
  for (let n = node; n && n.tag !== '#document'; n = n.parent) {
    if ('hidden' in n.attrs) return true;
  }
  return false;
}

function isNativeInteractive(node) {
  if (node.tag === 'button' || node.tag === 'select' || node.tag === 'textarea') return true;
  if (node.tag === 'input') return node.attrs.type !== 'hidden';
  if (node.tag === 'a') return 'href' in node.attrs;
  return false;
}

function isFocusableByTab(node) {
  if (isHidden(node) || 'disabled' in node.attrs) return false;
  const ti = node.attrs.tabindex;
  if (ti !== undefined) return Number(ti) >= 0;
  return isNativeInteractive(node);
}

function tabOrder(root) {
  return walk(root)
    .filter((n) => n.tag !== '#text' && n.tag !== '#document')
    .filter(isFocusableByTab)
    .map((n) => n.attrs.id);
}

/** aria-labelledby, aria-label, label[for], wrapping label, then own content. */
function accessibleName(node, root) {
  const all = walk(root);
  if (node.attrs['aria-labelledby']) {
    return norm(node.attrs['aria-labelledby'].split(/\s+/)
      .map((id) => all.find((n) => n.attrs.id === id))
      .filter(Boolean).map(text).join(' '));
  }
  if (node.attrs['aria-label']) return norm(node.attrs['aria-label']);
  if (node.tag === 'input') {
    const byFor = all.find((n) => n.tag === 'label' && n.attrs.for === node.attrs.id);
    if (byFor) return norm(text(byFor));
    for (let a = node.parent; a && a.tag !== '#document'; a = a.parent) {
      if (a.tag === 'label') return norm(text(a));
    }
    return '';
  }
  if (node.tag === 'button') return norm(text(node));
  return '';
}

afterEach(() => ui._reset());

// ─── Static checks ───────────────────────────────────────────────────────────

describe('index.html accessibility (static)', () => {
  const root = parseHtml(html);
  const nodes = walk(root).filter((n) => n.tag !== '#text');
  const interactive = nodes.filter((n) => isNativeInteractive(n) || n.attrs.tabindex !== undefined);

  it('has a language, a title and exactly one h1', () => {
    assert.equal(nodes.find((n) => n.tag === 'html').attrs.lang, 'en');
    assert.ok(norm(text(nodes.find((n) => n.tag === 'title'))).length > 0);
    assert.equal(nodes.filter((n) => n.tag === 'h1').length, 1);
  });

  it('ids are unique', () => {
    const ids = nodes.map((n) => n.attrs.id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length);
  });

  it('every interactive element has a non-empty accessible name (AC-FV-37)', () => {
    assert.deepEqual(
      interactive.map((n) => n.attrs.id),
      ['find-btn', 'lights-out-btn', 'stop-btn', 'object-list', 'guidance-toggle', 'facing-toggle', 'speak-toggle', 'counter-panel'],
    );
    for (const n of interactive) {
      assert.ok(accessibleName(n, root).length > 0, `${n.attrs.id} has an accessible name`);
    }
    const byId = (id) => nodes.find((n) => n.attrs.id === id);
    assert.equal(accessibleName(byId('find-btn'), root), 'Find');
    assert.equal(accessibleName(byId('lights-out-btn'), root), 'Lights Out');
    assert.equal(accessibleName(byId('stop-btn'), root), 'Stop');
    assert.equal(accessibleName(byId('object-list'), root), 'Or choose what to look for');
    assert.equal(accessibleName(byId('facing-toggle'), root), 'Camera faces me');
    assert.equal(byId('facing-toggle').attrs['aria-describedby'], 'facing-note');
    assert.ok(byId('facing-note'));
    assert.equal(accessibleName(byId('speak-toggle'), root), 'Speak results');
    assert.equal(accessibleName(byId('counter-panel'), root), 'Network counter');
  });

  it('the object list is a native-order listbox: one Tab stop right after Find, labelled, with a description (REQ-FV-51)', () => {
    const list = nodes.find((n) => n.attrs.id === 'object-list');
    assert.equal(list.tag, 'ul');
    assert.equal(list.attrs.role, 'listbox');
    assert.equal(list.attrs.tabindex, '0');
    assert.ok(!isHidden(list));
    assert.ok(norm(text(nodes.find((n) => n.attrs.id === 'object-list-hint'))).length > 0);
    assert.equal(list.attrs['aria-describedby'], 'object-list-hint');
    const order = nodes.indexOf(nodes.find((n) => n.attrs.id === 'find-btn'));
    const after = nodes.indexOf(list);
    const guidance = nodes.indexOf(nodes.find((n) => n.attrs.id === 'guidance-toggle'));
    assert.ok(order < after && after < guidance, 'DOM order: Find, list, Guiding sound');
  });

  it('aria-labelledby and label[for] targets exist', () => {
    const ids = new Set(nodes.map((n) => n.attrs.id).filter(Boolean));
    for (const n of nodes) {
      for (const id of (n.attrs['aria-labelledby'] ?? '').split(/\s+/).filter(Boolean)) {
        assert.ok(ids.has(id), `aria-labelledby target ${id}`);
      }
      if (n.tag === 'label' && n.attrs.for) {
        assert.ok(ids.has(n.attrs.for), `label for ${n.attrs.for}`);
      }
    }
  });

  it('no positive tabindex and no interactive element inside aria-hidden', () => {
    for (const n of nodes) {
      if (n.attrs.tabindex !== undefined) assert.ok(Number(n.attrs.tabindex) <= 0, n.attrs.id);
    }
    for (const n of interactive) {
      for (let a = n; a && a.tag !== '#document'; a = a.parent) {
        assert.notEqual(a.attrs['aria-hidden'], 'true', `${n.attrs.id} is not aria-hidden`);
      }
    }
  });

  it('the video preview is aria-hidden and not focusable', () => {
    const video = nodes.find((n) => n.tag === 'video');
    assert.equal(video.attrs['aria-hidden'], 'true');
    assert.ok(!isFocusableByTab(video));
  });

  it('the guiding-sound toggle is revealed (task 8) and has an accessible name', () => {
    const row = nodes.find((n) => n.attrs.id === 'guidance-row');
    assert.ok(!isHidden(row));
    const toggle = nodes.find((n) => n.attrs.id === 'guidance-toggle');
    assert.equal(accessibleName(toggle, root), 'Guiding sound');
  });
});

// ─── Tab sequence per phase ──────────────────────────────────────────────────

describe('Tab sequence (AC-FV-38)', () => {
  const REST = ['object-list', 'guidance-toggle', 'facing-toggle', 'speak-toggle', 'counter-panel'];
  // Find and Lights Out are Tab stops when no cycle runs; Stop only while one does.
  const FULL = ['find-btn', 'lights-out-btn', ...REST];
  const RUNNING = ['stop-btn', ...REST];
  const LOADING = REST;
  const expectedOrder = (phase) => {
    if (phase === 'ready' || phase === 'error') return FULL;
    if (phase === 'loading') return LOADING;
    return RUNNING;
  };

  function setup() {
    const d = makeDocument();
    ui._setDocument(d);
    return d;
  }

  it('initial page: Find, Lights Out, object list, Guiding sound, Camera faces me, Speak results, counter panel', () => {
    assert.deepEqual(tabOrder(setup().root), FULL);
  });

  // Team fix 3 Dec (outside Kiro, with our AI assistant): a choice during a cycle switches the search, so
  // the list is unavailable only while the models load.
  it('the object list is announced as unavailable only while the models load', () => {
    const expected = {
      loading: 'true', listening: 'false', confirming: 'false', searching: 'false',
      ready: 'false', error: 'false',
    };
    for (const [phase, value] of Object.entries(expected)) {
      const d = setup();
      ui.applyUpdate({ phase });
      assert.equal(d.getElementById('object-list').getAttribute('aria-disabled'), value, phase);
      assert.ok(tabOrder(d.root).includes('object-list'), `${phase}: still a Tab stop`);
      ui._reset();
    }
  });

  it('ready and error: Find is a Tab stop (error allows retry, F3/F9)', () => {
    for (const phase of ['ready', 'error']) {
      const d = setup();
      ui.applyUpdate({ phase });
      assert.equal(d.getElementById('find-btn').getAttribute('aria-busy'), 'false');
      assert.deepEqual(tabOrder(d.root), FULL, phase);
      ui._reset();
    }
  });

  it('loading, listening, confirming, searching: Find and Lights Out are skipped; Stop is a Tab stop while a cycle runs', () => {
    for (const phase of ['loading', 'listening', 'confirming', 'searching']) {
      const d = setup();
      ui.applyUpdate({ phase });
      assert.deepEqual(tabOrder(d.root), expectedOrder(phase), phase);
      ui._reset();
    }
  });

  it('property: Speak results and the counter panel are always reachable; Find and Lights Out only after ready or error, Stop only while a cycle runs, never while aria-busy', () => {
    fc.assert(fc.property(
      fc.array(
        fc.constantFrom('loading', 'ready', 'listening', 'confirming', 'searching', 'error'),
        { minLength: 1, maxLength: 12 },
      ),
      (phases) => {
        const d = makeDocument();
        ui._setDocument(d);
        for (const phase of phases) ui.applyUpdate({ phase });
        const order = tabOrder(d.root);
        const last = phases[phases.length - 1];
        const find = d.getElementById('find-btn');
        assert.ok(order.includes('speak-toggle'));
        assert.ok(order.includes('guidance-toggle'));
        assert.ok(order.includes('object-list'));
        assert.ok(order.includes('counter-panel'));
        assert.equal(order.includes('find-btn'), last === 'ready' || last === 'error');
        assert.equal(order.includes('lights-out-btn'), last === 'ready' || last === 'error');
        assert.equal(
          order.includes('stop-btn'),
          last === 'listening' || last === 'confirming' || last === 'searching',
        );
        assert.deepEqual(order, expectedOrder(last));
        if (order.includes('find-btn')) assert.equal(find.getAttribute('aria-busy'), 'false');
        assert.equal(order[order.length - 1], 'counter-panel');
        ui._reset();
      },
    ), { numRuns: 100 });
  });
});
