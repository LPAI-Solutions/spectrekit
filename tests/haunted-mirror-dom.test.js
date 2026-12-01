/**
 * tests/haunted-mirror-dom.test.js
 *
 * Task 1 — DOM snapshot tests for apps/haunted-mirror/index.html.
 * Uses a small hand-written HTML parser (no jsdom, no new dependency).
 * Covers: safety text present and static, Describe is a <button>,
 * result region aria-live="assertive", mode badge aria-live="polite",
 * camera explainer, video attributes, counter panel, speak toggle,
 * detail button hidden, and the "no external URLs" rule.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { ALLOWED_ORIGINS } from '../kit/net/allowlist.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const HTML_PATH = join(__dirname, '..', 'apps', 'haunted-mirror', 'index.html');

// ─── Minimal fake DOM ───────────────────────────────────────────────────────

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'source', 'track', 'wbr',
]);

/**
 * Parse a small, well-formed HTML document into a fake DOM tree.
 * Each node: { tag, attrs, children, parent, text }
 * Text content of a node includes the text of its descendants.
 * @param {string} html
 */
function parseHtml(html) {
  const root = { tag: '#document', attrs: {}, children: [], parent: null, text: '' };
  const stack = [root];
  const tagRe = /<(!doctype|!--[\s\S]*?--|\/?[a-zA-Z][^\s>/]*)[^>]*>/gi;
  let cursor = 0;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const between = html.slice(cursor, m.index).trim();
    if (between) appendText(stack[stack.length - 1], between);
    cursor = m.index + m[0].length;

    const raw = m[0];
    if (raw.startsWith('<!')) continue; // doctype or comment

    const name = raw.startsWith('</');
    const tag = raw.replace(/^<\/?/, '').replace(/\/?>$/, '').trim();

    if (name) {
      // closing tag: pop until matching open tag
      const idx = stack.findIndex(
        (n, i) => i > 0 && n.tag === tag,
      );
      if (idx > 0) stack.length = idx;
      continue;
    }

    const node = {
      tag: tag.split(/\s/)[0].toLowerCase(),
      attrs: parseAttrs(raw),
      children: [],
      parent: stack[stack.length - 1],
      text: '',
    };
    stack[stack.length - 1].children.push(node);
    if (!VOID_ELEMENTS.has(node.tag) && !raw.endsWith('/>')) stack.push(node);
  }
  return root;
}

function appendText(node, text) {
  const child = { tag: '#text', attrs: {}, children: [], parent: node, text };
  node.children.push(child);
}

/** Parse `name="value"`, `name='value'` and bare boolean attributes. */
function parseAttrs(rawTag) {
  const attrs = {};
  // Strip the tag name, the closing ">" (or "/>"), then the "<" if a
  // malformed tag left one. Without stripping ">" a trailing valueless
  // attribute such as `hidden>` is recorded under the key "hidden>".
  const body = rawTag
    .replace(/^<\/?[a-zA-Z][^\s>/]*/i, '')
    .replace(/\/?>$/, '')
    .replace(/<$/, '');
  const attrRe = /([^\s=]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+))?/g;
  let m;
  while ((m = attrRe.exec(body)) !== null) {
    const name = m[1].toLowerCase();
    // Quoted or unquoted value, or '' for a valueless boolean attribute.
    attrs[name] = m[2] !== undefined ? (m[4] ?? m[3] ?? m[2]) : '';
  }
  return attrs;
}

/** Full text content, including descendants. */
function textContent(node) {
  if (node.tag === '#text') return node.text;
  return node.children
    .map((c) => (c.text ?? '') + (c.tag === '#text' ? '' : textContent(c)))
    .join('');
}

function byId(node, id, out = []) {
  if (node.attrs && node.attrs.id === id) out.push(node);
  for (const c of node.children) byId(c, id, out);
  return out;
}

function byTag(node, tag, out = []) {
  if (node.tag === tag) out.push(node);
  for (const c of node.children) byTag(c, tag, out);
  return out;
}

/** Ancestor chain from node up to (excluding) root. */
function ancestors(node) {
  const chain = [];
  let n = node.parent;
  while (n && n.tag !== '#document') {
    chain.push(n);
    n = n.parent;
  }
  return chain;
}

/** True when the node or any ancestor carries a `hidden` attribute. */
function isHidden(node) {
  if (node.attrs.hidden !== undefined) return true;
  return ancestors(node).some((a) => a.attrs.hidden !== undefined);
}

// ─── Load and parse the page ─────────────────────────────────────────────────

const html = readFileSync(HTML_PATH, 'utf8');
const doc = parseHtml(html);

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('haunted-mirror index.html — task 1 DOM snapshot', () => {
  it('contains exactly one <h1> and it says "Haunted Mirror"', () => {
    const h1s = byTag(doc, 'h1');
    assert.equal(h1s.length, 1);
    assert.equal(textContent(h1s[0]), 'Haunted Mirror');
  });

  it('safety text is present with the exact required wording', () => {
    const els = byId(doc, 'safety-text');
    assert.equal(els.length, 1, 'safety text element must exist exactly once');
    const el = els[0];
    assert.equal(
      textContent(el).replace(/\s+/g, ' ').trim(),
      'Not a mobility aid. Do not use it to identify medication or cross streets.',
    );
  });

  it('safety text is static: no hidden state, no dynamic attributes, outside main', () => {
    const el = byId(doc, 'safety-text')[0];
    assert.equal(isHidden(el), false, 'safety text must not be hidden');
    assert.equal(el.tag, 'p');
    assert.equal(el.attrs['aria-live'], undefined, 'safety text is static, not a live region');
    assert.equal(el.attrs['data-phase'], undefined, 'no state-driven attributes');
    const inMain = ancestors(el).some((a) => a.tag === 'main');
    assert.equal(inMain, false, 'safety text must not sit inside the app-rendered main region');
  });

  it('the safety text appears verbatim in the raw HTML source (no JS templating)', () => {
    assert.ok(
      html.includes(
        'Not a mobility aid. Do not use it to identify medication or cross streets.',
      ),
      'the safety string must be a static literal in index.html',
    );
  });

  it('Describe is a native <button> with the label "Describe" and autofocus', () => {
    const els = byId(doc, 'describe-btn');
    assert.equal(els.length, 1);
    const btn = els[0];
    assert.equal(btn.tag, 'button');
    assert.equal(textContent(btn), 'Describe');
    assert.ok('autofocus' in btn.attrs, 'Describe must be the default focus target');
  });

  it('result region has aria-live="assertive" and aria-atomic', () => {
    const el = byId(doc, 'result-region')[0];
    assert.ok(el, 'result region must exist');
    assert.equal(el.attrs['aria-live'], 'assertive');
    assert.equal(el.attrs['aria-atomic'], 'true');
  });

  it('mode badge has aria-live="polite" and the exact basic-mode text', () => {
    const el = byId(doc, 'mode-badge')[0];
    assert.ok(el, 'mode badge must exist');
    assert.equal(el.attrs['aria-live'], 'polite');
    assert.equal(
      textContent(el).replace(/\s+/g, ' ').trim(),
      'Basic mode: names 80 common objects and their side.',
    );
  });

  it('camera explainer text is present before the video element', () => {
    const explainer = byId(doc, 'camera-explainer')[0];
    const video = byId(doc, 'preview')[0];
    assert.ok(explainer, 'camera explainer must exist');
    assert.ok(video, 'video preview must exist');
    // Both live inside <main>; walk the in-document source order via
    // the flat node list produced by a depth-first traversal.
    const allNodes = [];
    function walk(n) { allNodes.push(n); for (const c of n.children) walk(c); }
    walk(doc);
    const explainerIdx = allNodes.indexOf(explainer);
    const videoIdx = allNodes.indexOf(video);
    assert.ok(
      explainerIdx < videoIdx,
      'camera-explainer must precede the video element in DOM/source order',
    );
    assert.ok(
      textContent(explainer).length > 40,
      'explainer must explain what is requested, why, and what denial means',
    );
  });

  it('video element has autoplay and playsinline, and is not muted', () => {
    const video = byId(doc, 'preview')[0];
    assert.equal(video.tag, 'video');
    assert.ok('autoplay' in video.attrs);
    assert.ok('playsinline' in video.attrs);
    assert.equal(video.attrs.muted, undefined, 'muting the preview must not suppress TTS');
  });

  it('Detail button is a <button>, labelled "Detail (223 MB)", hidden by default', () => {
    const els = byId(doc, 'detail-btn');
    assert.equal(els.length, 1);
    const btn = els[0];
    assert.equal(btn.tag, 'button');
    assert.equal(textContent(btn), 'Detail (223 MB)');
    assert.ok('hidden' in btn.attrs, 'detail button starts hidden');
  });

  it('detail progress region is a polite live region, hidden by default', () => {
    const el = byId(doc, 'detail-progress')[0];
    assert.ok(el);
    assert.equal(el.attrs['aria-live'], 'polite');
    assert.ok('hidden' in el.attrs);
  });

  it('Speak results toggle is a checkbox, checked by default, with a label', () => {
    const inputs = byId(doc, 'speak-toggle');
    assert.equal(inputs.length, 1);
    const input = inputs[0];
    assert.equal(input.attrs.type, 'checkbox');
    assert.ok('checked' in input.attrs, 'toggle defaults to on');
    const labels = byTag(doc, 'label').filter((l) => l.attrs.for === 'speak-toggle');
    assert.equal(labels.length, 1, 'toggle must have an associated label');
    assert.equal(textContent(labels[0]), 'Speak results');
  });

  it('counter panel is always visible with the zero-state label and an origins list', () => {
    const panel = byId(doc, 'counter-panel')[0];
    assert.equal(panel.tag, 'aside');
    assert.ok(panel.attrs['aria-label'], 'counter panel needs an accessible name');
    assert.equal(isHidden(panel), false, 'counter panel must not be hidden');
    const label = byId(doc, 'counter-label')[0];
    assert.equal(textContent(label), 'Since load: 0 requests');
    assert.ok(byId(doc, 'counter-origins')[0], 'origin breakdown container must exist');
  });

  it('loads main.js as an ES module and styles from the same origin', () => {
    const scripts = byTag(doc, 'script');
    const moduleScripts = scripts.filter((s) => s.attrs.type === 'module');
    assert.equal(moduleScripts.length, 1);
    assert.equal(moduleScripts[0].attrs.src, 'main.js');
    const links = byTag(doc, 'link').filter((l) => l.attrs.rel === 'stylesheet');
    assert.equal(links.length, 1);
    assert.equal(links[0].attrs.href, 'styles.css');
  });

  it('contains no external URLs outside the kit/net allowlist', () => {
    const urls = html.match(/https?:\/\/[^\s"'<>)]+/g) || [];
    assert.deepEqual(urls, [], `unexpected absolute URLs: ${urls.join(', ')}`);
    // relative references only, resolved against the site's own origin
    const srcs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    for (const src of srcs) {
      assert.ok(
        !/^[a-z]+:\/\//.test(src),
        `only relative asset URLs allowed, got "${src}"`,
      );
    }
  });
});
