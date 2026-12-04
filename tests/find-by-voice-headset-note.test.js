/**
 * tests/find-by-voice-headset-note.test.js
 *
 * Task 22 (REQ-FV-66, AC-FV-92 – AC-FV-95): the Bluetooth and open-microphone
 * note on the Find by Voice page and in the README. Text only: these tests
 * also check that no behaviour file was given the note.
 *
 * Node only, no jsdom: the same small HTML parser as the other page tests.
 * The browser and headset part (AC-FV-96) is a team step.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (...parts) => readFileSync(path.join(ROOT, ...parts), 'utf8');

const NOTE =
  'Bluetooth headphones play in mono while the microphone is on. '
  + 'For the guiding sound from the side, use wired headphones or the built-in microphone.';

const BULLET_MIC_ON =
  'After the first Find, the microphone stays on until you close the page, so the app can hear "stop" during a search. '
  + 'The browser shows that it is on. '
  + 'Audio is processed on your device and not sent anywhere (checked: offline, the page counter shows 0 requests).';

const BULLET_BLUETOOTH =
  'Bluetooth headphones switch to mono while the microphone is on, so the guiding sound cannot come from the side. '
  + 'Use wired headphones, or choose the built-in microphone as the input. '
  + 'Closing the microphone during the search is a known limit we have not changed yet.';

// ─── Minimal HTML parser (as in find-by-voice-dom.test.js) ──────────────────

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

function parseHtml(source) {
  const root = { tag: '#document', attrs: {}, children: [], parent: null, text: '' };
  const stack = [root];
  const re = /<(!doctype|!--[\s\S]*?--|\/?[a-zA-Z][^\s>/]*)[^>]*>/gi;
  let cursor = 0;
  let m;
  while ((m = re.exec(source)) !== null) {
    const between = source.slice(cursor, m.index).trim();
    const top = stack[stack.length - 1];
    if (between) top.children.push({ tag: '#text', attrs: {}, children: [], parent: top, text: between });
    cursor = m.index + m[0].length;
    const raw = m[0];
    if (raw.startsWith('<!')) continue; // doctype and comments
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

const norm = (s) => s.replace(/\s+/g, ' ').trim();
const textOf = (n) => (n.tag === '#text' ? n.text : n.children.map(textOf).join(' '));
function all(node, out = []) {
  out.push(node);
  for (const c of node.children) all(c, out);
  return out;
}
const ancestors = (n) => {
  const chain = [];
  for (let a = n.parent; a && a.tag !== '#document'; a = a.parent) chain.push(a);
  return chain;
};

const html = read('apps', 'find-by-voice', 'index.html');
const doc = parseHtml(html);
const nodes = all(doc).filter((n) => n.tag !== '#text');
const byId = (id) => nodes.filter((n) => n.attrs.id === id);

// ─── AC-FV-92: the note, its text and its place ─────────────────────────────

describe('AC-FV-92: #headset-note on the Find by Voice page', () => {
  it('exists exactly once, as a <p>, with the exact text', () => {
    const found = byId('headset-note');
    assert.equal(found.length, 1);
    assert.equal(found[0].tag, 'p');
    assert.equal(norm(textOf(found[0])), NOTE);
  });

  it('is the next element after the Guiding sound label, and #guidance-note follows it', () => {
    const toggle = byId('guidance-toggle')[0];
    const label = ancestors(toggle).find((a) => a.tag === 'label');
    assert.ok(label, 'the checkbox is inside its label');
    assert.equal(norm(textOf(label)), 'Guiding sound');

    const siblings = label.parent.children.filter((n) => n.tag !== '#text');
    const at = siblings.indexOf(label);
    assert.equal(siblings[at + 1].attrs.id, 'headset-note');
    assert.equal(siblings[at + 2].attrs.id, 'guidance-note');
  });

  it('is inside <main>, so it is part of the normal reading order', () => {
    assert.ok(ancestors(byId('headset-note')[0]).some((a) => a.tag === 'main'));
  });
});

// ─── AC-FV-93: not a live region, no new control ────────────────────────────

describe('AC-FV-93: plain text in the reading order, not announced, not a control', () => {
  const note = byId('headset-note')[0];

  it('has no aria-live, live-region role, aria-hidden, hidden or tabindex', () => {
    for (const attr of ['aria-live', 'aria-atomic', 'aria-relevant', 'role', 'aria-hidden', 'hidden', 'tabindex']) {
      assert.equal(note.attrs[attr], undefined, `no ${attr}`);
    }
  });

  it('has no ancestor with aria-live, a live-region role, aria-hidden or hidden', () => {
    for (const a of ancestors(note)) {
      assert.equal(a.attrs['aria-live'], undefined, `${a.tag} has no aria-live`);
      assert.ok(!['status', 'alert', 'log'].includes(a.attrs.role), `${a.tag} has no live role`);
      assert.equal(a.attrs['aria-hidden'], undefined, `${a.tag} is not aria-hidden`);
      assert.equal(a.attrs.hidden, undefined, `${a.tag} is not hidden`);
    }
  });

  it('contains nothing but text (no control, no link, no child element)', () => {
    assert.deepEqual(note.children.filter((c) => c.tag !== '#text'), []);
  });

  it('the interactive elements are the ones of the a11y test, and ids stay unique', () => {
    const interactive = nodes.filter((n) => ['button', 'select', 'textarea'].includes(n.tag)
      || (n.tag === 'input' && n.attrs.type !== 'hidden')
      || (n.tag === 'a' && 'href' in n.attrs)
      || n.attrs.tabindex !== undefined);
    assert.deepEqual(
      interactive.map((n) => n.attrs.id),
      ['find-btn', 'lights-out-btn', 'stop-btn', 'object-list', 'guidance-toggle', 'facing-toggle', 'speak-toggle', 'counter-panel'],
    );
    const ids = nodes.map((n) => n.attrs.id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length);
  });

  it('the safety text is unchanged', () => {
    const safety = byId('safety-text')[0];
    assert.equal(
      norm(textOf(safety)),
      'Not a mobility aid. Do not use it to identify medication or cross streets.',
    );
  });
});

// ─── AC-FV-94: README ───────────────────────────────────────────────────────

describe('AC-FV-94: README bullets in "What it can and cannot do"', () => {
  const readme = read('README.md');
  const start = readme.indexOf('## What it can and cannot do');
  const end = readme.indexOf('\n## ', start + 1);
  const section = readme.slice(start, end);
  const bullets = section.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim());

  it('the section exists', () => {
    assert.ok(start >= 0 && end > start);
  });

  it('has the microphone-stays-on bullet, word for word, once', () => {
    assert.equal(bullets.filter((b) => b === BULLET_MIC_ON).length, 1);
  });

  it('has the Bluetooth bullet, word for word, once', () => {
    assert.equal(bullets.filter((b) => b === BULLET_BLUETOOTH).length, 1);
  });

  it('the existing bullets are still there (the guiding sound, Lights Out and speech ones)', () => {
    for (const start of ['Guiding sound (optional, Find by Voice)', 'Lights Out (optional, Find by Voice)', 'Speech recognition is not dictation']) {
      assert.ok(bullets.some((b) => b.startsWith(start)), start);
    }
  });
});

// ─── AC-FV-95: versions and scope ───────────────────────────────────────────

describe('AC-FV-95: shell version and scope (no behaviour change)', () => {
  const main = read('apps', 'find-by-voice', 'main.js');
  const manifest = JSON.parse(read('apps', 'find-by-voice', 'shell-manifest.json'));

  it('OFFLINE_VERSION and the manifest version are equal and at least "12"', () => {
    const m = /OFFLINE_VERSION\s*=\s*'([^']+)'/.exec(main);
    assert.ok(m, 'main.js defines OFFLINE_VERSION');
    assert.equal(m[1], manifest.version);
    assert.ok(Number(manifest.version) >= 12, 'raised from 11');
  });

  it('mic.js, kit/hear/ and main.js do not mention the note or Bluetooth', () => {
    const files = [
      ['apps', 'find-by-voice', 'mic.js'],
      ['apps', 'find-by-voice', 'main.js'],
      ...readdirSync(path.join(ROOT, 'kit', 'hear')).map((f) => ['kit', 'hear', f]),
    ];
    for (const parts of files) {
      assert.doesNotMatch(read(...parts), /bluetooth|headset/i, parts.join('/'));
    }
  });

  it('Haunted Mirror and the landing page do not have the note', () => {
    const files = [
      ['index.html'],
      ...readdirSync(path.join(ROOT, 'apps', 'haunted-mirror')).map((f) => ['apps', 'haunted-mirror', f]),
    ];
    for (const parts of files) {
      assert.doesNotMatch(read(...parts), /headset-note/, parts.join('/'));
    }
  });

  it('the new page text contains no URL', () => {
    assert.doesNotMatch(NOTE, /https?:\/\//);
    assert.equal(/https?:\/\//.test(textOf(byId('headset-note')[0])), false);
  });
});
