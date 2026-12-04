/**
 * tests/haunted-mirror-a11y.test.js
 *
 * Task 9 — accessibility checks that run in Node (no axe-core, no browser).
 *
 *   1. Static checks on index.html: language, title, one h1, unique ids,
 *      every interactive element has an accessible name, no positive
 *      tabindex, interactive elements are not aria-hidden.
 *   2. Tab sequence: the real index.html is parsed, the real ui.js
 *      (applyUpdate, setDetailAvailable, hideDetailButton) mutates it, and
 *      the Tab order is computed from the result for every major state.
 *
 * Not covered here (team step in the browser check, see tasks.md task 9):
 * the axe-core audit, the browser's computed accessibility tree, and
 * colour contrast.
 * → REQ-HM-33, REQ-HM-35, AC-HM-36, AC-HM-37
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fc from 'fast-check';

import * as ui from '../apps/haunted-mirror/ui.js';

const HTML_PATH = join(
  dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'haunted-mirror', 'index.html',
);
const html = readFileSync(HTML_PATH, 'utf8');

// ─── Minimal HTML parser with just enough DOM for ui.js ──────────────────────

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'source', 'track', 'wbr']);

function parseAttrs(rawTag) {
  const attrs = {};
  const body = rawTag
    .replace(/^<\/?[a-zA-Z][^\s>/]*/i, '')
    .replace(/\/?>$/, '');
  const re = /([^\s=]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+))?/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] !== undefined ? (m[4] ?? m[3] ?? m[2]) : '';
  }
  return attrs;
}

/** Give a parsed node the few DOM methods that ui.js uses. */
function decorate(node) {
  node.setAttribute = (n, v) => { node.attrs[n] = String(v); };
  node.getAttribute = (n) => (n in node.attrs ? node.attrs[n] : null);
  node.removeAttribute = (n) => { delete node.attrs[n]; };
  node.hasAttribute = (n) => n in node.attrs;
  node.addEventListener = () => {};
  node.remove = () => {
    node.parent.children = node.parent.children.filter((c) => c !== node);
  };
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
    if (between) {
      stack[stack.length - 1].children.push(
        decorate({ tag: '#text', attrs: {}, children: [], parent: stack[stack.length - 1], text: between }),
      );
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
    const node = decorate({
      tag, attrs: parseAttrs(raw), children: [], parent: stack[stack.length - 1], text: '',
    });
    stack[stack.length - 1].children.push(node);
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

/** Native controls plus anything with a non-negative tabindex. */
function isFocusableByTab(node, root) {
  if (isHidden(node) || 'disabled' in node.attrs) return false;
  const ti = node.attrs.tabindex;
  if (ti !== undefined) return Number(ti) >= 0;
  return isNativeInteractive(node) && root !== null;
}

/** Tab order for tabindex 0 / absent: document order. */
function tabOrder(root) {
  return walk(root)
    .filter((n) => n.tag !== '#text' && n.tag !== '#document')
    .filter((n) => isFocusableByTab(n, root))
    .map((n) => n.attrs.id);
}

/** Simplified accessible-name computation: aria-labelledby, aria-label, label[for], content. */
function accessibleName(node, root) {
  const all = walk(root);
  if (node.attrs['aria-labelledby']) {
    return norm(node.attrs['aria-labelledby'].split(/\s+/)
      .map((id) => all.find((n) => n.attrs.id === id))
      .filter(Boolean).map(text).join(' '));
  }
  if (node.attrs['aria-label']) return norm(node.attrs['aria-label']);
  if (node.tag === 'input') {
    const label = all.find((n) => n.tag === 'label' && n.attrs.for === node.attrs.id);
    return label ? norm(text(label)) : '';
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

  it('every interactive element has a non-empty accessible name (AC-HM-36)', () => {
    assert.deepEqual(
      interactive.map((n) => n.attrs.id),
      ['describe-btn', 'detail-btn', 'facing-toggle', 'speak-toggle', 'counter-panel'],
    );
    for (const n of interactive) {
      assert.ok(accessibleName(n, root).length > 0, `${n.attrs.id} has an accessible name`);
    }
    assert.equal(accessibleName(nodes.find((n) => n.attrs.id === 'describe-btn'), root), 'Describe');
    assert.equal(accessibleName(nodes.find((n) => n.attrs.id === 'speak-toggle'), root), 'Speak results');
    assert.equal(accessibleName(nodes.find((n) => n.attrs.id === 'facing-toggle'), root), 'Camera faces me');
    assert.equal(nodes.find((n) => n.attrs.id === 'facing-toggle').attrs['aria-describedby'], 'facing-note');
    assert.equal(accessibleName(nodes.find((n) => n.attrs.id === 'counter-panel'), root), 'Network counter');
  });

  it('aria-labelledby and label[for] targets exist', () => {
    const ids = new Set(nodes.map((n) => n.attrs.id).filter(Boolean));
    for (const n of nodes) {
      for (const id of (n.attrs['aria-labelledby'] ?? '').split(/\s+/).filter(Boolean)) {
        assert.ok(ids.has(id), `aria-labelledby target ${id}`);
      }
      if (n.tag === 'label') assert.ok(ids.has(n.attrs.for), `label for ${n.attrs.for}`);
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
    assert.ok(!isFocusableByTab(video, root));
  });
});

// ─── Tab sequence per state ──────────────────────────────────────────────────

describe('Tab sequence (AC-HM-37)', () => {
  function setup() {
    const d = makeDocument();
    ui._setDocument(d);
    return d;
  }

  it('initial page: Describe, Speak results, counter panel; Detail is skipped while hidden', () => {
    const d = setup();
    assert.deepEqual(tabOrder(d.root), ['describe-btn', 'facing-toggle', 'speak-toggle', 'counter-panel']);
  });

  it('ready, no WebGPU: Detail button removed, same three stops', () => {
    const d = setup();
    ui.setDetailAvailable(false);
    ui.applyUpdate({ phase: 'ready' });
    assert.deepEqual(tabOrder(d.root), ['describe-btn', 'facing-toggle', 'speak-toggle', 'counter-panel']);
  });

  it('ready, WebGPU: Describe, Detail, Speak results, counter panel', () => {
    const d = setup();
    ui.setDetailAvailable(true);
    ui.applyUpdate({ phase: 'ready' });
    assert.deepEqual(
      tabOrder(d.root),
      ['describe-btn', 'detail-btn', 'facing-toggle', 'speak-toggle', 'counter-panel'],
    );
  });

  it('after detail load the Detail button is gone from the sequence', () => {
    const d = setup();
    ui.setDetailAvailable(true);
    ui.applyUpdate({ phase: 'ready', mode: 'detail' });
    ui.hideDetailButton();
    assert.deepEqual(tabOrder(d.root), ['describe-btn', 'facing-toggle', 'speak-toggle', 'counter-panel']);
  });

  it('loading and describing: Describe is skipped, the other stops stay reachable', () => {
    for (const phase of ['loading', 'describing']) {
      const d = setup();
      ui.applyUpdate({ phase });
      assert.deepEqual(tabOrder(d.root), ['facing-toggle', 'speak-toggle', 'counter-panel'], phase);
    }
  });

  it('after an error the app is back in phase ready: Describe is a Tab stop again (F3/F9)', () => {
    const d = setup();
    ui.applyUpdate({ phase: 'describing' });
    ui.applyUpdate({ error: 'Nothing came back from the camera.', phase: 'ready' });
    assert.equal(d.getElementById('describe-btn').getAttribute('aria-busy'), 'false');
    assert.deepEqual(tabOrder(d.root), ['describe-btn', 'facing-toggle', 'speak-toggle', 'counter-panel']);
  });

  it('property: Speak results and the counter panel are always reachable; Describe only when enabled and not busy', () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom('loading', 'ready', 'describing', 'error'), { minLength: 1, maxLength: 12 }),
      fc.boolean(),
      (phases, gpu) => {
        const d = makeDocument();
        ui._setDocument(d);
        ui.setDetailAvailable(gpu);
        for (const phase of phases) ui.applyUpdate({ phase });
        const order = tabOrder(d.root);
        const last = phases[phases.length - 1];
        const describeBtn = d.getElementById('describe-btn');
        assert.ok(order.includes('speak-toggle'));
        assert.ok(order.includes('counter-panel'));
        assert.equal(order.includes('describe-btn'), last === 'ready');
        if (order.includes('describe-btn')) {
          assert.equal(describeBtn.getAttribute('aria-busy'), 'false');
        }
        assert.equal(order.includes('detail-btn'), gpu);
        // Describe comes first, the counter panel last.
        assert.equal(order[order.length - 1], 'counter-panel');
        ui._reset();
      },
    ), { numRuns: 100 });
  });
});
