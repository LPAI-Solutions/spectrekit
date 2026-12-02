/**
 * tests/look.test.js — the look of the landing page in both apps, and the
 * shared module kit/look/look.js.
 *
 * Landing page: REQ-LP-20, REQ-LP-21, AC-LP-20 – AC-LP-22.
 * Haunted Mirror: REQ-HM-48, REQ-HM-49, AC-HM-58 – AC-HM-64.
 * Find by Voice:  REQ-FV-69, REQ-FV-70, AC-FV-98 – AC-FV-104.
 *
 * Node only, no jsdom: the CSS is read as text and the custom property values
 * are used to compute WCAG contrast, as tests/pages-workflow.test.js does for
 * the landing page. What needs a real browser (axe-core in both looks at
 * 1280x720 and 360x640, screenshots, the first-frame look, forced colours) is a
 * team step: AC-HM-65, AC-FV-105.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fc from 'fast-check';

import { LOOK_KEY, DEFAULT_LOOK, lookFromStorage, applyLook } from '../kit/look/look.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const APPS = {
  'haunted-mirror': {
    buttons: ['describe-btn', 'detail-btn'],
    manifestVersionMin: 8,
  },
  'find-by-voice': {
    buttons: ['find-btn', 'lights-out-btn', 'stop-btn'],
    manifestVersionMin: 14,
  },
};

/** The properties an app copies from the landing page. */
const SHARED_PROPS = [
  'bg', 'ink', 'muted', 'accent', 'focus', 'card', 'edge',
  'title-font', 'title-glow', 'title-spacing', 'card-radius',
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, ' ');
const stripJsComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const squash = (s) => s.replace(/\s+/g, ' ').trim();

/** Relative luminance of "#rrggbb" (WCAG 2.x). */
function luminance(hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/i, `not a 6-digit hex colour: ${hex}`);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two "#rrggbb" colours. */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text between the braces that open at css[openIdx] (a "{"). */
function braceBlock(css, openIdx) {
  assert.equal(css[openIdx], '{');
  let depth = 0;
  for (let i = openIdx; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(openIdx + 1, i);
  }
  throw new Error('unbalanced braces');
}

/** All blocks whose header matches `header` (a RegExp source ending before "{"). */
function blocksOf(css, header) {
  const out = [];
  const re = new RegExp(`${header}\\s*\\{`, 'g');
  let m;
  while ((m = re.exec(css)) !== null) {
    const open = m.index + m[0].length - 1;
    const inner = braceBlock(css, open);
    out.push({ inner, from: m.index, to: open + inner.length + 2 });
  }
  return out;
}

/** The innermost rules of a stylesheet: { header, body } with squashed headers. */
function rulesOf(css) {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ header: squash(m[1]), body: m[2] }));
}

/** Custom property declarations of a block, values squashed. */
const customProps = (text) => Object.fromEntries(
  [...text.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], squash(m[2])]),
);

/** The value of one declaration in a rule body, or undefined. */
function declared(body, prop) {
  const m = new RegExp(`(?<![-\\w])${prop}:\\s*([^;]+);`).exec(body);
  return m ? squash(m[1]) : undefined;
}

/** "3px" or "0.25rem" in pixels (root 16 px); NaN for anything else. */
function toPx(value) {
  const m = /^([\d.]+)(px|rem)$/.exec(squash(value ?? ''));
  if (!m) return NaN;
  return Number(m[1]) * (m[2] === 'rem' ? 16 : 1);
}

/** Split the forced-colors block off a stylesheet. */
function splitForced(css) {
  const [fc_] = blocksOf(css, '@media\\s*\\(forced-colors:\\s*active\\)');
  assert.ok(fc_, 'a @media (forced-colors: active) block exists');
  return { inner: fc_.inner, rest: css.slice(0, fc_.from) + css.slice(fc_.to) };
}

/** The landing page's two looks: look a, and look b merged over look a. */
function landingLooks() {
  const css = stripCssComments(read('index.html').match(/<style>([\s\S]*?)<\/style>/)[1]);
  const a = customProps(blocksOf(css, '(?<![\\w\\]-])body')[0].inner);
  const b = { ...a, ...customProps(blocksOf(css, 'body\\[data-look="b"\\]')[0].inner) };
  return { a, b };
}

/** An app's two looks as declared in its styles.css (b is only the override block). */
function appLooks(app) {
  const css = stripCssComments(read(`apps/${app}/styles.css`));
  const bodyBlocks = blocksOf(css, '(?<![\\w\\]-])body');
  const bBlocks = blocksOf(css, 'body\\[data-look="b"\\]');
  assert.ok(bodyBlocks.length >= 1, `${app}: a body rule`);
  assert.equal(bBlocks.length, 1, `${app}: exactly one body[data-look="b"] rule`);
  return {
    css,
    a: customProps(bodyBlocks[0].inner),
    bOverride: customProps(bBlocks[0].inner),
  };
}

function fakeStorage(initial) {
  const data = new Map(initial === undefined ? [] : [[LOOK_KEY, initial]]);
  const calls = [];
  return {
    data,
    calls,
    getItem: (k) => { calls.push(['getItem', k]); return data.has(k) ? data.get(k) : null; },
    setItem: (k, v) => { calls.push(['setItem', k]); data.set(k, String(v)); },
    removeItem: (k) => { calls.push(['removeItem', k]); data.delete(k); },
    clear: () => { calls.push(['clear']); data.clear(); },
  };
}

const JUNK = ['a', '', 'B', 'c', 'null', 'undefined', '{"look":"b"}', ' b', 'b ', 'bb', '1', '<script>'];

// ─── kit/look/look.js ────────────────────────────────────────────────────────

describe('kit/look/look.js: lookFromStorage (REQ-LP-20, AC-LP-20)', () => {
  it('exports the key of the landing page and "a" as the default', () => {
    assert.equal(LOOK_KEY, 'spectrekit-look');
    assert.equal(DEFAULT_LOOK, 'a');
  });

  it('gives "a" when nothing is stored and "b" for a stored "b"', () => {
    assert.equal(lookFromStorage(fakeStorage()), 'a');
    assert.equal(lookFromStorage(fakeStorage('b')), 'b');
  });

  it('gives "a" for a stored "a" and for every junk value', () => {
    for (const junk of JUNK) assert.equal(lookFromStorage(fakeStorage(junk)), 'a', JSON.stringify(junk));
  });

  it('gives "a" for a null or undefined storage and for a getItem that throws', () => {
    for (const s of [null, undefined, {}, { getItem() { throw new Error('denied'); } }]) {
      assert.doesNotThrow(() => lookFromStorage(s));
      assert.equal(lookFromStorage(s), 'a');
    }
  });

  it('property: the result is "b" for exactly the string "b" and "a" for any other string', () => {
    fc.assert(fc.property(fc.string(), (s) => {
      assert.equal(lookFromStorage(fakeStorage(s)), s === 'b' ? 'b' : 'a');
    }), { numRuns: 300 });
  });

  it('reads only the look key and never writes', () => {
    const s = fakeStorage('b');
    lookFromStorage(s);
    assert.deepEqual(s.calls, [['getItem', LOOK_KEY]]);
    assert.deepEqual([...s.data.entries()], [[LOOK_KEY, 'b']]);
  });
});

describe('kit/look/look.js: applyLook (REQ-LP-20, AC-LP-20)', () => {
  const rootWith = (storage) => {
    const attrs = [];
    return {
      attrs,
      root: {
        localStorage: storage,
        document: { body: { setAttribute: (k, v) => { attrs.push([k, v]); } } },
      },
    };
  };

  it('sets data-look on the body once and returns the look', () => {
    for (const [stored, look] of [[undefined, 'a'], ['b', 'b'], ['a', 'a'], ['junk', 'a']]) {
      const { root, attrs } = rootWith(fakeStorage(stored));
      assert.equal(applyLook(root), look);
      assert.deepEqual(attrs, [['data-look', look]]);
    }
  });

  it('does not write to the storage', () => {
    const s = fakeStorage('b');
    applyLook(rootWith(s).root);
    assert.ok(s.calls.every(([name]) => name === 'getItem'), JSON.stringify(s.calls));
  });

  it('gives "a" and does not throw when reading the storage property throws', () => {
    const attrs = [];
    const root = {
      get localStorage() { throw new Error('SecurityError'); },
      document: { body: { setAttribute: (k, v) => attrs.push([k, v]) } },
    };
    assert.doesNotThrow(() => applyLook(root));
    assert.equal(applyLook(root), 'a');
    assert.deepEqual(attrs.at(-1), ['data-look', 'a']);
  });

  it('gives "a" when localStorage is null or getItem throws', () => {
    for (const s of [null, undefined, { getItem() { throw new Error('denied'); } }]) {
      const { root, attrs } = rootWith(s);
      assert.equal(applyLook(root), 'a');
      assert.deepEqual(attrs, [['data-look', 'a']]);
    }
  });

  it('does not throw without a document, without a body, or when setAttribute throws', () => {
    assert.equal(applyLook({ localStorage: fakeStorage() }), 'a');
    assert.equal(applyLook({ localStorage: fakeStorage('b') }), 'b', 'the look is returned even without a page');
    assert.equal(applyLook({ localStorage: fakeStorage(), document: {} }), 'a');
    assert.equal(
      applyLook({
        localStorage: fakeStorage(),
        document: { body: { setAttribute() { throw new Error('nope'); } } },
      }),
      'a',
    );
    assert.equal(applyLook(null), 'a');
  });
});

describe('kit/look/look.js: source and the landing page script (AC-LP-21)', () => {
  const src = stripJsComments(read('kit/look/look.js'));

  it('has no import, no storage write, no timer, no listener and no request', () => {
    assert.doesNotMatch(src, /^\s*import\b/m);
    assert.doesNotMatch(src, /\b(setItem|removeItem)\b|\.clear\s*\(/);
    assert.doesNotMatch(src, /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|setTimeout|setInterval|addEventListener)\b/);
    assert.doesNotMatch(src, /sessionStorage|indexedDB|document\.cookie|caches/);
    assert.doesNotMatch(read('kit/look/look.js'), /https?:|\/\/[a-z]/i);
  });

  it('uses the same key and the same rule as the inline script of index.html', () => {
    const html = read('index.html');
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    assert.equal(script.match(/var KEY = '([^']+)'/)[1], LOOK_KEY);

    const landingLook = (storage) => {
      const attrs = {};
      const document = { body: { setAttribute: (k, v) => { attrs[k] = v; } }, querySelectorAll: () => [] };
      vm.runInNewContext(script, { window: { localStorage: storage }, document });
      return attrs['data-look'];
    };
    for (const stored of [undefined, 'b', ...JUNK]) {
      assert.equal(lookFromStorage(fakeStorage(stored)), landingLook(fakeStorage(stored)), JSON.stringify(stored));
    }
    const throwing = { getItem() { throw new Error('denied'); } };
    assert.equal(lookFromStorage(throwing), landingLook(throwing));
    assert.equal(lookFromStorage(null), landingLook(null));
  });
});

// ─── The apps ────────────────────────────────────────────────────────────────

for (const [app, info] of Object.entries(APPS)) {
  describe(`${app}: custom properties equal the landing page (AC-LP-22, REQ-LP-21)`, () => {
    const landing = landingLooks();
    const { a, bOverride } = appLooks(app);

    it('declares every shared property for look a and look b, and nothing else', () => {
      for (const k of SHARED_PROPS) {
        assert.ok(k in a, `look a --${k}`);
        assert.ok(k in bOverride, `look b --${k}`);
      }
      for (const k of Object.keys(a)) assert.ok(SHARED_PROPS.includes(k), `--${k} is not a scene property`);
      for (const k of Object.keys(bOverride)) assert.ok(SHARED_PROPS.includes(k), `--${k} is not a scene property`);
    });

    it('has the same value as index.html for look a', () => {
      for (const [k, v] of Object.entries(a)) assert.equal(v, landing.a[k], `--${k}`);
    });

    it('has the same value as index.html for look b', () => {
      for (const [k, v] of Object.entries(bOverride)) assert.equal(v, landing.b[k], `--${k}`);
    });

    it('the two looks differ in the colours', () => {
      for (const k of ['bg', 'ink', 'accent', 'focus', 'card', 'edge']) {
        assert.notEqual(a[k], bOverride[k], `--${k}`);
      }
    });
  });

  describe(`${app}: night look, colours and contrast (REQ-${app === 'find-by-voice' ? 'FV-69' : 'HM-48'})`, () => {
    const { css, a, bOverride } = appLooks(app);
    const { rest } = splitForced(css);
    const looks = { 'look a': a, 'look b': { ...a, ...bOverride } };
    const rules = rulesOf(rest);

    it('is night only: color-scheme dark, no colour-scheme query, no light variant', () => {
      assert.match(css, /:root\s*\{[^}]*color-scheme:\s*dark\s*;/);
      assert.doesNotMatch(css, /prefers-color-scheme/);
      assert.doesNotMatch(css, /color-scheme:[^;]*light/);
      for (const v of Object.values(looks)) assert.ok(luminance(v.bg) < 0.03, v.bg);
    });

    it('loads nothing: no url(), no @import, no @font-face, no http(s), no image', () => {
      assert.doesNotMatch(css, /url\s*\(|@import|@font-face/i);
      assert.doesNotMatch(read(`apps/${app}/styles.css`), /https?:|\/\/[a-z]/i);
    });

    it('uses only these text colours: --ink, --muted, and --bg on --accent', () => {
      const allowed = new Set(['var(--ink)', 'var(--muted)', 'var(--bg)']);
      let seen = 0;
      for (const { header, body } of rules) {
        const color = declared(body, 'color');
        if (color === undefined) continue;
        seen += 1;
        assert.ok(allowed.has(color), `${header}: color ${color}`);
        const bg = declared(body, 'background');
        if (color === 'var(--bg)') assert.equal(bg, 'var(--accent)', `${header}: --bg text only on --accent`);
        if (bg === 'var(--accent)') assert.equal(color, 'var(--bg)', `${header}: text on --accent is --bg`);
      }
      assert.ok(seen >= 3, 'text colours are set');
      for (const { header, body } of rules) {
        const bg = declared(body, 'background');
        if (bg === undefined) continue;
        assert.ok(
          ['var(--bg)', 'var(--card)', 'var(--accent)', '#000'].includes(bg),
          `${header}: background ${bg}`,
        );
      }
    });

    for (const [name, v] of Object.entries(looks)) {
      it(`${name}: every text and background pair has at least 7:1`, () => {
        for (const text of ['ink', 'muted']) {
          for (const back of ['bg', 'card']) {
            const ratio = contrast(v[text], v[back]);
            assert.ok(ratio >= 7, `--${text} on --${back}: ${ratio.toFixed(2)}`);
          }
        }
        const chosen = contrast(v.bg, v.accent);
        assert.ok(chosen >= 7, `--bg on --accent: ${chosen.toFixed(2)}`);
      });

      it(`${name}: focus ring and card edge have at least 3:1 against --bg and --card`, () => {
        for (const back of ['bg', 'card']) {
          for (const k of ['focus', 'edge']) {
            const ratio = contrast(v[k], v[back]);
            assert.ok(ratio >= 3, `--${k} on --${back}: ${ratio.toFixed(2)}`);
          }
        }
      });
    }

    it('the only hex colour is #000, and only in #preview (and in the Lights Out layer of Find by Voice)', () => {
      const allowedHeaders = app === 'find-by-voice'
        ? [/^#preview$/, /^#lights-out-layer$/]
        : [/^#preview$/];
      for (const { header, body } of rulesOf(css)) {
        const withoutProps = body.replace(/--[\w-]+:[^;]+;/g, '');
        const hex = withoutProps.match(/#[0-9a-f]{3,8}\b/gi) ?? [];
        if (hex.length === 0) continue;
        assert.ok(allowedHeaders.some((re) => re.test(header)), `hex colour in ${header}`);
        for (const h of hex) assert.equal(h.toLowerCase(), '#000', `${header}: ${h}`);
      }
    });

    it('no opacity dims text (disabled controls use a dashed border and --muted)', () => {
      for (const { header, body } of rules) {
        if (header.startsWith('#lights-out-layer')) continue;
        assert.doesNotMatch(body, /(?<![-\w])opacity\s*:/, header);
      }
      const disabled = rules.find((r) => r.header === 'button:disabled');
      assert.ok(disabled, 'a button:disabled rule');
      assert.equal(declared(disabled.body, 'border-style'), 'dashed');
      assert.equal(declared(disabled.body, 'color'), 'var(--muted)');
    });

    it('the heading uses the title font; the preview stays black-backed', () => {
      const h1 = rules.find((r) => r.header === 'h1');
      assert.ok(h1, 'an h1 rule');
      assert.equal(declared(h1.body, 'font-family'), 'var(--title-font)');
      assert.equal(declared(h1.body, 'letter-spacing'), 'var(--title-spacing)');
      assert.equal(declared(h1.body, 'text-shadow'), 'var(--title-glow)');
      const preview = rules.find((r) => r.header === '#preview');
      assert.ok(preview, 'a #preview rule');
      assert.equal(declared(preview.body, 'background'), '#000');
    });

    it('the safety text stays bold and is never hidden', () => {
      const safety = rules.filter((r) => r.header.includes('#safety-text'));
      assert.ok(safety.length >= 1);
      assert.ok(safety.some((r) => declared(r.body, 'font-weight') === 'bold'));
      for (const { body } of safety) {
        assert.doesNotMatch(body, /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:|clip|height\s*:\s*0/);
      }
    });

    it('no rule hides a note, a result or the "I heard" line, or sets display on a button', () => {
      for (const { header, body } of rules) {
        if (/#(?:heard-line|headset-note|result-region|mode-badge|detail-progress)/.test(header)) {
          assert.doesNotMatch(body, /display\s*:\s*none|visibility\s*:\s*hidden/, header);
        }
        if (/^button\b|#\w+-btn/.test(header)) {
          assert.doesNotMatch(body, /(?<![-\w])display\s*:/, `${header} keeps the hidden attribute working`);
        }
      }
    });
  });

  describe(`${app}: focus rings and sizes (AC-${app === 'find-by-voice' ? 'FV-100, AC-FV-101' : 'HM-60, AC-HM-61'})`, () => {
    const { css } = appLooks(app);
    const { rest } = splitForced(css);
    const rules = rulesOf(rest);
    const ruleFor = (...headers) => rules.find((r) => headers.includes(r.header));

    const ringSelectors = [
      ['button', ['button:focus-visible']],
      ['checkbox', ['input[type="checkbox"]:focus-visible']],
      ['counter panel', ['#counter-panel:focus-visible', '#counter-panel:focus']],
      ...(app === 'find-by-voice'
        ? [['object list', ['#object-list:focus-visible', '#object-list:focus']]]
        : []),
    ];
    for (const [name, headers] of ringSelectors) {
      it(`${name}: a visible focus ring of at least 3 px, solid, in --focus`, () => {
        const rule = ruleFor(...headers);
        assert.ok(rule, `a rule for ${headers.join(' or ')}`);
        const m = /^([\d.]+(?:px|rem))\s+solid\s+var\(--focus\)$/.exec(declared(rule.body, 'outline') ?? '');
        assert.ok(m, `outline in ${rule.header}: ${rule.body}`);
        assert.ok(toPx(m[1]) >= 3, `${m[1]} is at least 3 px`);
        assert.ok(declared(rule.body, 'outline-offset'), 'has an offset');
      });
    }

    it('no rule removes an outline', () => {
      assert.doesNotMatch(css, /outline\s*:\s*(none|0\b)/);
      assert.doesNotMatch(css, /outline-style\s*:\s*none/);
      assert.doesNotMatch(css, /outline-width\s*:\s*0/);
    });

    it('every button is at least 3rem high with text of at least 1.25rem', () => {
      const rule = ruleFor('button');
      assert.ok(rule, 'a rule for button');
      assert.ok(toPx(declared(rule.body, 'min-height')) >= 48, `min-height ${declared(rule.body, 'min-height')}`);
      assert.ok(toPx(declared(rule.body, 'font-size')) >= 20, `font-size ${declared(rule.body, 'font-size')}`);
    });

    it('the pages have these buttons as native buttons, and no id rule makes them smaller', () => {
      const html = read(`apps/${app}/index.html`);
      for (const id of info.buttons) {
        assert.match(html, new RegExp(`<button id="${id}"`), id);
      }
      for (const { header, body } of rules) {
        if (!info.buttons.some((id) => header.includes(`#${id}`))) continue;
        const size = declared(body, 'font-size');
        if (size !== undefined) assert.ok(toPx(size) >= 20, `${header}: ${size}`);
        const high = declared(body, 'min-height');
        if (high !== undefined) assert.ok(toPx(high) >= 48, `${header}: ${high}`);
        assert.doesNotMatch(body, /(?<![-\w])(max-height|height)\s*:/, `${header} sets no fixed height`);
      }
    });

    it('a checkbox is at least 24 px (WCAG 2.2 target size)', () => {
      const rule = ruleFor('input[type="checkbox"]');
      assert.ok(rule, 'a checkbox rule');
      assert.ok(toPx(declared(rule.body, 'width')) >= 24);
      assert.ok(toPx(declared(rule.body, 'height')) >= 24);
    });
  });

  describe(`${app}: forced colours (AC-${app === 'find-by-voice' ? 'FV-102' : 'HM-62'})`, () => {
    const { css } = appLooks(app);
    const { inner } = splitForced(css);

    it('uses system colours, no hex colour, and keeps every border', () => {
      assert.match(inner, /background:\s*Canvas/);
      assert.match(inner, /color:\s*CanvasText/);
      assert.match(inner, /ButtonText/);
      assert.match(inner, /GrayText/);
      assert.doesNotMatch(inner, /#[0-9a-f]{3,8}\b/i);
      assert.doesNotMatch(css, /forced-color-adjust\s*:\s*none/);
      assert.doesNotMatch(inner, /border[\w-]*\s*:\s*(none|0\b)/);
      assert.doesNotMatch(inner, /border-width\s*:\s*0/);
    });

    it('sets the focus rings to Highlight', () => {
      assert.match(inner, /outline-color:\s*Highlight/);
      for (const sel of ['button:focus-visible', 'input[type="checkbox"]:focus-visible', '#counter-panel:focus-visible']) {
        assert.ok(inner.includes(sel), `${sel} in the forced-colors block`);
      }
      if (app === 'find-by-voice') {
        assert.ok(inner.includes('#object-list:focus'));
        assert.match(inner, /HighlightText/);
      }
    });

    it('draws cards with a border of their own', () => {
      for (const sel of ['button', '#counter-panel']) {
        const rule = rulesOf(inner).find((r) => r.header.split(',').map(squash).includes(sel));
        assert.ok(rule, `${sel} in the forced-colors block`);
        assert.match(rule.body, /border-color:\s*ButtonText/);
      }
    });
  });

  describe(`${app}: no new motion (AC-${app === 'find-by-voice' ? 'FV-103' : 'HM-63'})`, () => {
    const { css } = appLooks(app);

    it('has no animation and no @keyframes', () => {
      assert.doesNotMatch(css, /(?<![-\w])animation[\w-]*\s*:|@keyframes/);
      assert.doesNotMatch(css, /scroll-behavior/);
    });

    it(app === 'find-by-voice'
      ? 'has no transition except the two of the Lights Out layer'
      : 'has no transition at all', () => {
      for (const { header, body } of rulesOf(css)) {
        if (!/(?<![-\w])transition\s*:/.test(body)) continue;
        assert.equal(app, 'find-by-voice', `${header}: transition`);
        assert.ok(header.startsWith('#lights-out-layer'), `${header}: transition`);
      }
    });
  });

  describe(`${app}: the page and main.js (REQ-${app === 'find-by-voice' ? 'FV-70' : 'HM-49'}, AC-${app === 'find-by-voice' ? 'FV-104' : 'HM-64'})`, () => {
    const html = read(`apps/${app}/index.html`);
    const main = read(`apps/${app}/main.js`);
    const code = stripJsComments(main);
    const marker = "if (typeof window !== 'undefined')";
    const bootstrap = code.slice(code.indexOf(marker));

    it('index.html has no data-look, no switch, no inline script, and one module script', () => {
      assert.ok(!/data-look/.test(html));
      assert.ok(!/name="look"|Trick or treat|<fieldset/i.test(html));
      const scripts = html.match(/<script\b[^>]*>/g) ?? [];
      assert.equal(scripts.length, 1);
      assert.match(scripts[0], /type="module"\s+src="main\.js"/);
      assert.equal((html.match(/<link\s[^>]*rel="stylesheet"/g) ?? []).length, 1);
    });

    it('the safety text is the first element after the heading', () => {
      assert.match(html, /<h1>[^<]*<\/h1>\s*<p id="safety-text">/);
    });

    it('main.js imports applyLook from the kit and calls it once, first in the browser bootstrap', () => {
      assert.equal(
        (code.match(/import\s*\{\s*applyLook\s*\}\s*from\s*'\.\.\/\.\.\/kit\/look\/look\.js';/g) ?? []).length,
        1,
      );
      assert.ok(code.indexOf(marker) > 0, 'browser bootstrap exists');
      assert.equal(code.split('applyLook(').length - 1, 1, 'one call');
      assert.match(bootstrap, /^if \(typeof window !== 'undefined'\) \{\s*applyLook\(\);/);
      assert.ok(bootstrap.indexOf('applyLook(') < bootstrap.indexOf('createDeferredRegistration('));
      assert.doesNotMatch(bootstrap, /await\s/);
      assert.doesNotMatch(code, /\blook\b.*\bsetItem\b|spectrekit-look/, 'main.js neither names the key nor writes it');
    });

    it('main.js does not mention the storage object (Find by Voice: no app script does, AC-FV-32); only the kit module reads it', () => {
      const dir = join(ROOT, 'apps', app);
      const files = app === 'find-by-voice'
        ? readdirSync(dir).filter((n) => n.endsWith('.js'))
        : ['main.js'];
      for (const f of files) {
        assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /localStorage/, f);
      }
      assert.match(read('kit/look/look.js'), /localStorage/);
    });

    it('look.js is in the shell manifest and the versions were raised together', () => {
      const manifest = JSON.parse(read(`apps/${app}/shell-manifest.json`));
      assert.ok(manifest.shellUrls.includes('../../kit/look/look.js'));
      assert.equal(manifest.shellUrls.filter((u) => u.includes('look')).length, 1);
      const version = /export const OFFLINE_VERSION = '(\d+)';/.exec(main)?.[1];
      assert.equal(version, manifest.version, 'main.js and manifest versions match');
      assert.ok(Number(manifest.version) >= info.manifestVersionMin, `version ${manifest.version}`);
    });

    it('the module is part of the static import graph of main.js (so the manifest test covers it)', () => {
      assert.ok(/from '\.\.\/\.\.\/kit\/look\/look\.js'/.test(code));
    });
  });
}

// ─── Find by Voice only ──────────────────────────────────────────────────────

describe('find-by-voice: object list, Lights Out layer and notes keep their place (REQ-FV-69 points 2, 8, 9)', () => {
  const css = stripCssComments(read('apps/find-by-voice/styles.css'));
  const { rest, inner } = splitForced(css);
  const rules = rulesOf(rest);
  const html = read('apps/find-by-voice/index.html');

  it('the chosen entry is --bg on --accent, and the disabled list is dashed and muted, not dimmed', () => {
    const chosen = rules.find((r) => r.header === '#object-list [aria-selected="true"]');
    assert.ok(chosen);
    assert.equal(declared(chosen.body, 'background'), 'var(--accent)');
    assert.equal(declared(chosen.body, 'color'), 'var(--bg)');
    const off = rules.find((r) => r.header === '#object-list[aria-disabled="true"]');
    assert.ok(off);
    assert.equal(declared(off.body, 'border-style'), 'dashed');
    assert.equal(declared(off.body, 'color'), 'var(--muted)');
    assert.doesNotMatch(off.body, /opacity/);
  });

  it('the object list is a card with an edge and scrolls as before', () => {
    const list = rules.find((r) => r.header === '#object-list');
    assert.ok(list);
    assert.equal(declared(list.body, 'background'), 'var(--card)');
    assert.match(declared(list.body, 'border'), /^2px solid var\(--edge\)$/);
    assert.equal(declared(list.body, 'max-height'), '12rem');
    assert.equal(declared(list.body, 'overflow-y'), 'auto');
    assert.match(inner, /#object-list \[aria-selected="true"\]\s*\{[^}]*Highlight/);
  });

  it('the Lights Out layer rules and the layer fade are exactly as before', () => {
    const flat = squash(css);
    for (const rule of [
      '#lights-out-layer { position: fixed; inset: 0; z-index: 1000; background: #000; opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 250ms linear, visibility 0s linear 250ms; }',
      '#lights-out-layer[data-on="true"] { opacity: 1; visibility: visible; transition: opacity 250ms linear; }',
      '@media (prefers-reduced-motion: reduce) { #lights-out-layer, #lights-out-layer[data-on="true"] { transition: none; } }',
    ]) {
      assert.ok(flat.includes(rule), `unchanged: ${rule.slice(0, 50)}…`);
    }
  });

  it('index.html keeps the order of the heard line, the headset note and the layer', () => {
    const at = (s) => html.indexOf(s);
    assert.ok(at('id="result-region"') > 0);
    assert.ok(at('id="result-region"') < at('id="heard-line"'));
    assert.ok(at('id="guidance-row"') < at('id="headset-note"'));
    assert.ok(at('id="headset-note"') < at('id="guidance-note"'));
    assert.ok(at('id="lights-out-layer"') > at('id="counter-panel"'));
    assert.ok(at('<script') > at('id="lights-out-layer"'));
  });
});
