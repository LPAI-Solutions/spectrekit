/**
 * tests/find-by-voice-dom.test.js
 *
 * Task 3: DOM snapshot tests for apps/find-by-voice/index.html.
 * Small purpose-built HTML parser, no jsdom, no new dependency.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const HTML_PATH = join(__dirname, '..', 'apps', 'find-by-voice', 'index.html');
const SAFETY = 'Not a mobility aid. Do not use it to identify medication or cross streets.';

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
    const node = { tag, attrs: parseAttrs(raw), children: [], parent: top, text: '' };
    top.children.push(node);
    if (!VOID.has(tag) && !raw.endsWith('/>')) stack.push(node);
  }
  return root;
}

const textContent = (n) => (n.tag === '#text' ? n.text : n.children.map(textContent).join(' '));
const norm = (s) => s.replace(/\s+/g, ' ').trim();

function all(node, out = []) {
  out.push(node);
  for (const c of node.children) all(c, out);
  return out;
}
const byId = (root, id) => all(root).filter((n) => n.attrs.id === id);
const byTag = (root, tag) => all(root).filter((n) => n.tag === tag);
function ancestors(node) {
  const chain = [];
  for (let n = node.parent; n && n.tag !== '#document'; n = n.parent) chain.push(n);
  return chain;
}
const isHidden = (n) => [n, ...ancestors(n)].some((x) => x.attrs.hidden !== undefined);

const html = readFileSync(HTML_PATH, 'utf8');
const doc = parseHtml(html);

describe('find-by-voice index.html: task 3 DOM snapshot', () => {
  it('has exactly one <h1>, "Find by Voice"', () => {
    const h1s = byTag(doc, 'h1');
    assert.equal(h1s.length, 1);
    assert.equal(norm(textContent(h1s[0])), 'Find by Voice');
  });

  it('safety text is exact, static, visible and outside <main>', () => {
    const els = byId(doc, 'safety-text');
    assert.equal(els.length, 1);
    const el = els[0];
    assert.equal(norm(textContent(el)), SAFETY);
    assert.ok(html.includes(SAFETY), 'literal in the HTML source');
    assert.equal(isHidden(el), false);
    assert.equal(el.attrs['aria-live'], undefined);
    assert.equal(el.attrs['data-phase'], undefined);
    assert.equal(ancestors(el).some((a) => a.tag === 'main'), false);
  });

  it('Find is a native <button> labelled "Find" with autofocus, not busy', () => {
    const els = byId(doc, 'find-btn');
    assert.equal(els.length, 1);
    assert.equal(els[0].tag, 'button');
    assert.equal(norm(textContent(els[0])), 'Find');
    assert.ok('autofocus' in els[0].attrs);
    assert.equal(els[0].attrs['aria-busy'], 'false');
    assert.equal(els[0].attrs.disabled, undefined);
  });

  it('result region is aria-live="assertive"', () => {
    const el = byId(doc, 'result-region')[0];
    assert.ok(el);
    assert.equal(el.attrs['aria-live'], 'assertive');
    assert.equal(el.attrs['aria-atomic'], 'true');
  });

  it('mode badge is aria-live="polite"', () => {
    const el = byId(doc, 'mode-badge')[0];
    assert.ok(el);
    assert.equal(el.attrs['aria-live'], 'polite');
  });

  it('permission explainer covers camera, microphone and denial, and precedes the video', () => {
    const ex = byId(doc, 'permission-explainer')[0];
    const video = byId(doc, 'preview')[0];
    assert.ok(ex && video);
    const nodes = all(doc);
    assert.ok(nodes.indexOf(ex) < nodes.indexOf(video));
    const t = norm(textContent(ex)).toLowerCase();
    assert.match(t, /camera/);
    assert.match(t, /microphone/);
    assert.match(t, /deny/);
  });

  it('usage hint says short phrases work better than single words, with no accuracy or dictation promise', () => {
    const el = byId(doc, 'usage-hint')[0];
    assert.ok(el);
    const t = norm(textContent(el)).toLowerCase();
    assert.match(t, /short phrases work better than single words/);
    assert.doesNotMatch(t, /accurate/);
    assert.doesNotMatch(t, /dictat/);
    assert.doesNotMatch(t, /anything you say|any word|any sentence/);
  });

  it('video has autoplay and playsinline and is not muted', () => {
    const v = byId(doc, 'preview')[0];
    assert.equal(v.tag, 'video');
    assert.ok('autoplay' in v.attrs);
    assert.ok('playsinline' in v.attrs);
    assert.equal(v.attrs.muted, undefined);
  });

  it('Speak results toggle is a labelled checkbox, on by default', () => {
    const input = byId(doc, 'speak-toggle')[0];
    assert.equal(input.attrs.type, 'checkbox');
    assert.ok('checked' in input.attrs);
    const labels = byTag(doc, 'label').filter((l) => l.attrs.for === 'speak-toggle');
    assert.equal(labels.length, 1);
    assert.equal(norm(textContent(labels[0])), 'Speak results');
  });

  it('Guiding sound toggle is a labelled checkbox, on by default, visible (task 8)', () => {
    const input = byId(doc, 'guidance-toggle')[0];
    assert.ok(input);
    assert.equal(input.attrs.type, 'checkbox');
    assert.ok('checked' in input.attrs);
    assert.equal(isHidden(input), false);
    const label = ancestors(input).find((a) => a.tag === 'label');
    assert.ok(label);
    assert.equal(norm(textContent(label)), 'Guiding sound');
  });

  it('guiding sound note says larger in the picture is not a distance measurement', () => {
    const note = byId(doc, 'guidance-note')[0];
    assert.ok(note);
    assert.equal(isHidden(note), false);
    assert.match(norm(textContent(note)).toLowerCase(), /not a distance measurement/);
  });

  it('counter panel is visible, named, a Tab stop, with zero-state label', () => {
    const panel = byId(doc, 'counter-panel')[0];
    assert.equal(panel.tag, 'aside');
    assert.ok(panel.attrs['aria-label']);
    assert.equal(panel.attrs.tabindex, '0');
    assert.equal(isHidden(panel), false);
    assert.equal(norm(textContent(byId(doc, 'counter-label')[0])), 'Since load: 0 requests');
    assert.ok(byId(doc, 'counter-origins')[0]);
  });

  it('loads main.js as one module and styles.css, nothing else', () => {
    const scripts = byTag(doc, 'script');
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0].attrs.type, 'module');
    assert.equal(scripts[0].attrs.src, 'main.js');
    const links = byTag(doc, 'link').filter((l) => l.attrs.rel === 'stylesheet');
    assert.equal(links.length, 1);
    assert.equal(links[0].attrs.href, 'styles.css');
  });

  it('contains no absolute URLs', () => {
    assert.deepEqual(html.match(/https?:\/\/[^\s"'<>)]+/g) || [], []);
  });
});
