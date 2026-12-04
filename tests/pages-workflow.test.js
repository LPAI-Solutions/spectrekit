/**
 * tests/pages-workflow.test.js
 *
 * The GitHub Pages workflow and the landing page (index.html at the root).
 * The workflow is checked as text (no YAML parser, no new dependency).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { ALLOWED_ORIGINS } from '../kit/net/allowlist.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const SAFETY = 'Not a mobility aid. Do not use it to identify medication or cross streets.';

// ─── Workflow ────────────────────────────────────────────────────────────────

describe('.github/workflows/pages.yml', () => {
  const yml = read('.github/workflows/pages.yml');
  const lines = yml.split('\n');

  it('runs on push to main and on manual dispatch', () => {
    assert.match(yml, /^on:\s*\n\s+push:\s*\n\s+branches:\s*\[main\]/m);
    assert.match(yml, /^\s+workflow_dispatch:/m);
  });

  it('has pages: write and id-token: write permissions and the pages concurrency group', () => {
    assert.match(yml, /^permissions:[\s\S]*?\n\s+pages: write/m);
    assert.match(yml, /^permissions:[\s\S]*?\n\s+id-token: write/m);
    assert.match(yml, /^concurrency:\s*\n\s+group: pages\s*$/m);
  });

  it('uses only official actions/* actions, each pinned to a major version', () => {
    const uses = lines
      .map((l) => l.match(/^\s*(?:-\s+)?uses:\s*(\S+)/))
      .filter(Boolean)
      .map((m) => m[1]);
    assert.ok(uses.length >= 4, 'checkout, setup-node, upload, deploy at least');
    for (const u of uses) assert.match(u, /^actions\/[\w-]+@v\d+$/, u);
    for (const name of ['checkout', 'setup-node', 'upload-pages-artifact', 'deploy-pages']) {
      assert.ok(uses.some((u) => u.startsWith(`actions/${name}@`)), name);
    }
  });

  it('uses Node 22', () => {
    assert.match(yml, /node-version:\s*22\s*$/m);
  });

  it('runs npm ci, then npm run vendor, then builds _site, then uploads it', () => {
    const at = (re) => lines.findIndex((l) => re.test(l));
    const ci = at(/^\s*run:\s*npm ci\s*$/);
    const vendor = at(/^\s*run:\s*npm run vendor\s*$/);
    const build = at(/cp -R apps /);
    const upload = at(/uses:\s*actions\/upload-pages-artifact@/);
    const deploy = at(/uses:\s*actions\/deploy-pages@/);
    for (const [name, i] of Object.entries({ ci, vendor, build, upload, deploy })) {
      assert.ok(i >= 0, `${name} step present`);
    }
    assert.ok(ci < vendor && vendor < build && build < upload && upload < deploy);
    assert.match(yml, /upload-pages-artifact@v\d+\s*\n\s+with:\s*\n\s+path:\s*_site\s*$/m);
  });

  it('copies only index.html, sw.js, shell-manifest.json, apps, kit, vendor and onnx-wasm into _site (Version 4: the worker and manifest of the landing page)', () => {
    const copies = lines.filter((l) => /^\s*cp\s/.test(l)).map((l) => l.trim());
    const sources = copies.map((l) => l.split(/\s+/).filter((t) => !t.startsWith('-') && t !== 'cp'));
    assert.deepEqual(
      sources.map((s) => s[0]).sort(),
      ['apps', 'index.html', 'kit', 'onnx-wasm', 'shell-manifest.json', 'sw.js', 'vendor'],
    );
    for (const s of sources) {
      assert.equal(s.length, 2, `cp takes one source and one target: ${s.join(' ')}`);
      assert.ok(s[1].startsWith('_site/'), `target inside _site: ${s[1]}`);
    }
    // No other command may put anything else into _site.
    const body = lines.filter((l) => /_site/.test(l) && !/^\s*#/.test(l));
    for (const l of body) {
      for (const bad of ['node_modules', 'tests', '.kiro', 'docs', 'scripts', '.github']) {
        assert.ok(!l.includes(bad), `${bad} must not appear in: ${l.trim()}`);
      }
    }
  });

  it('sets the source link of the landing page in _site and fails if that did not work', () => {
    assert.match(yml, /SOURCE_URL:\s*\$\{\{ github\.server_url \}\}\/\$\{\{ github\.repository \}\}/);
    assert.match(yml, /sed -i .*#source-link.*_site\/index\.html/);
    assert.match(yml, /grep -q 'href="#source-link"' _site\/index\.html/);
  });
});

// ─── Landing page ────────────────────────────────────────────────────────────

describe('index.html (landing page): static accessibility checks', () => {
  const html = read('index.html');
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const stripTags = (s) => norm(s.replace(/<[^>]*>/g, ' '));

  it('has lang, a title "SpectreKit" and exactly one h1', () => {
    assert.match(html, /<html lang="en">/);
    assert.equal(stripTags(html.match(/<title>([\s\S]*?)<\/title>/)[1]), 'SpectreKit');
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1);
  });

  it('ids are unique', () => {
    const ids = [...html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length);
  });

  it('has the safety text exactly, and the privacy sentence', () => {
    const text = stripTags(html.replace(/<style[\s\S]*?<\/style>/, ''));
    assert.ok(text.includes(SAFETY));
    assert.ok(text.includes('Camera and voice never leave your device.'));
    assert.ok(text.includes('about 53 MB for Haunted Mirror'));
    assert.ok(text.includes('about 44 MB for the speech model of Find by Voice'));
  });

  it('every link has a non-empty name; the two app links are exact and relative', () => {
    const links = [...html.matchAll(/<a\s([^>]*)>([\s\S]*?)<\/a>/g)]
      .map((m) => ({ attrs: m[1], name: stripTags(m[2]) }));
    assert.ok(links.length >= 3);
    for (const l of links) assert.ok(l.name.length > 0, l.attrs);
    const byName = Object.fromEntries(links.map((l) => [l.name, l.attrs]));
    assert.match(byName['Haunted Mirror — says what is in front of the camera'], /href="apps\/haunted-mirror\/"/);
    assert.match(byName['Find by Voice — finds an object you name'], /href="apps\/find-by-voice\/"/);
    assert.ok(byName['Source code'], 'source link present');
    assert.match(byName['Source code'], /href="#source-link"/, 'placeholder replaced by the workflow');
  });

  it('has no positive tabindex, no external CSS, JS, fonts or images (one inline script for the look switch, REQ-LP-19)', () => {
    assert.ok(!/tabindex="[1-9]/.test(html));
    assert.equal((html.match(/<script\b/gi) ?? []).length, 1, 'exactly one script');
    assert.ok(!/<script[^>]*\ssrc=/i.test(html), 'the script has no src');
    assert.ok(!/<link[^>]+rel="stylesheet"/i.test(html));
    assert.ok(!/<(img|image|iframe|object|embed|source|video|audio)\b/i.test(html));
    assert.ok(!/@import|@font-face/i.test(html));
    assert.ok(!/url\((?!#)/i.test(html), 'url() only points to a fragment of the same page');
  });

  it('contains no absolute URL; only the allowlist origins could ever appear', () => {
    const urls = html.match(/(?:https?:)?\/\/[^\s"'<>)]+/g) ?? [];
    for (const u of urls) {
      assert.ok(ALLOWED_ORIGINS.some((o) => u.startsWith(o)), `URL not allowed: ${u}`);
    }
    for (const m of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
      assert.ok(!m[1].startsWith('/'), `root-absolute link: ${m[1]}`);
    }
  });
});


// ─── Landing page: spec landing-page (REQ-LP-1 … REQ-LP-10) ──────────────────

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

/** All blocks whose header matches `header` (a RegExp source ending before "{"). Returns { inner, from, to }. */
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

const varsOf = (text) => Object.fromEntries(
  [...text.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]),
);

describe('index.html (landing page): content, order and picture', () => {
  const html = read('index.html');
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const stripTags = (s) => norm(s.replace(/<[^>]*>/g, ' '));
  const at = (s) => html.indexOf(s);

  it('has the tagline in #privacy-text, right after the h1', () => {
    const m = html.match(/<h1>([^<]*)<\/h1>\s*<p id="privacy-text"[^>]*>([\s\S]*?)<\/p>/);
    assert.ok(m, 'h1 followed by #privacy-text');
    assert.equal(norm(m[1]), 'SpectreKit');
    assert.equal(
      norm(m[2]),
      'Apps that see, hear and speak for blind and low-vision people. Camera and voice never leave your device.',
    );
  });

  it('has the ids safety-text, privacy-text, download-note and source-link, once each', () => {
    for (const id of ['safety-text', 'privacy-text', 'download-note', 'source-link']) {
      assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
    }
  });

  it('has no draft note', () => {
    const text = stripTags(html.replace(/<style[\s\S]*?<\/style>/, ''));
    assert.ok(!/\bdraft\b/i.test(text));
    assert.ok(!/working title/i.test(text));
    assert.ok(!/id="draft/.test(html));
  });

  it('has the two app links with exact relative hrefs, in order, as styled buttons', () => {
    const links = [...html.matchAll(/<a\s([^>]*)>/g)].map((m) => m[1]);
    const hm = links.findIndex((a) => /href="apps\/haunted-mirror\/"/.test(a));
    const fv = links.findIndex((a) => /href="apps\/find-by-voice\/"/.test(a));
    assert.ok(hm >= 0 && fv > hm, 'both links, Haunted Mirror first');
    for (const i of [hm, fv]) assert.match(links[i], /class="card"/);
  });

  it('puts the safety text before every link in the markup', () => {
    const safety = at('id="safety-text"');
    assert.ok(safety > 0);
    assert.ok(safety < at('<a '), 'safety text before the first link');
    assert.ok(safety < at('href="apps/haunted-mirror/"'));
    assert.ok(safety < at('href="apps/find-by-voice/"'));
  });

  it('puts offline note, download note and source link after the app links, in this order', () => {
    const order = [
      'href="apps/find-by-voice/"', 'id="offline-note"', 'id="download-note"', 'id="source-link"',
    ].map(at);
    assert.ok(order.every((i) => i > 0), String(order));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.match(html, /<p id="offline-note">Works offline after the first visit; the counter on each page shows 0 requests\.<\/p>/);
  });

  // REQ-LP-2 (one ghost SVG in three colours) is replaced by REQ-LP-11 (the scene); see the
  // tests "scene and looks" below.
  it('reads in this DOM order: heading, sentence, safety text, first card, second card, switch (REQ-LP-13, AC-LP-19)', () => {
    const order = [
      '<h1>', 'id="privacy-text"', 'id="safety-text"',
      'href="apps/haunted-mirror/"', 'href="apps/find-by-voice/"', '<fieldset',
    ].map(at);
    assert.ok(order.every((i) => i > 0), String(order));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.ok(at('</fieldset>') < at('id="offline-note"'), 'the rest comes after the switch');
  });
});

describe('index.html (landing page): no request, no URL', () => {
  const html = read('index.html');

  it('contains no http(s) URL and no protocol-relative URL anywhere', () => {
    assert.ok(!/https?:/i.test(html), 'http(s):');
    assert.ok(!/\/\//.test(html), '//');
  });

  it('uses only relative links, a fragment or a data: icon', () => {
    for (const m of html.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
      assert.ok(
        /^(?:apps\/[\w-]+\/|#[\w-]+|data:image\/svg\+xml,[^"]+)$/.test(m[1]),
        `unexpected reference: ${m[1].slice(0, 60)}`,
      );
    }
  });

  it('has no external script, stylesheet, web font or image element', () => {
    assert.ok(!/<script[^>]*\ssrc=/i.test(html));
    assert.ok(!/<link[^>]+rel="stylesheet"/i.test(html));
    assert.ok(!/@font-face|@import/i.test(html));
    assert.ok(!/url\((?!#)/i.test(html));
    assert.ok(!/<(img|image|picture|iframe|object|embed|source|video|audio)\b/i.test(html));
    assert.equal((html.match(/<style>/g) ?? []).length, 1);
  });

  it('the inline script makes no request and stores nothing but the look', () => {
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    assert.ok(!/fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|import\s*\(|document\.cookie|sessionStorage|indexedDB|caches/.test(script));
    assert.ok(!/https?:|\/\//.test(script));
    const keys = [...script.matchAll(/(?:get|set)Item\(([^,)]*)/g)].map((m) => m[1].trim());
    assert.ok(keys.length > 0);
    for (const k of keys) assert.equal(k, 'KEY');
    assert.match(script, /var KEY = 'spectrekit-look';/);
  });
});

describe('index.html (landing page): colours and contrast, both looks (REQ-LP-6, REQ-LP-16, REQ-LP-17)', () => {
  const html = read('index.html');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, ' ');

  const lookA = varsOf(blocksOf(css, '(?<![\\w\\]-])body')[0].inner);
  const lookBBlock = blocksOf(css, 'body\\[data-look="b"\\]');
  const lookB = { ...lookA, ...varsOf(lookBBlock[0]?.inner ?? '') };

  it('declares look a on body and look b as an override on body[data-look="b"], once each', () => {
    assert.equal(blocksOf(css, '(?<![\\w\\]-])body').length, 1);
    assert.equal(lookBBlock.length, 1);
    for (const k of ['bg', 'wall1', 'wall2', 'ink', 'muted', 'accent', 'focus', 'card', 'edge', 'ghost']) {
      assert.ok(varsOf(blocksOf(css, '(?<![\\w\\]-])body')[0].inner)[k], `look a --${k}`);
      assert.ok(varsOf(lookBBlock[0].inner)[k], `look b --${k}`);
      assert.notEqual(lookA[k], lookB[k], `--${k} differs between the looks`);
    }
  });

  it('is a night scene in both looks: dark background, dark colour scheme, no light scheme', () => {
    for (const v of [lookA, lookB]) assert.ok(luminance(v.bg) < 0.03, v.bg);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(lookA.bg.slice(i, i + 2), 16));
    assert.ok(b > r && b > g, 'look a leans blue-purple');
    assert.match(css, /:root\s*\{\s*color-scheme:\s*dark\s*;\s*\}/);
    assert.ok(!/prefers-color-scheme/.test(css), 'no colour-scheme media query');
    assert.ok(!/color-scheme:[^;]*light/.test(css));
  });

  for (const [name, p] of [['look a (spooky)', () => lookA], ['look b (friendly)', () => lookB]]) {
    describe(name, () => {
      it('body text, muted text and link have at least 7:1 against the page background', () => {
        const v = p();
        for (const k of ['ink', 'muted', 'accent']) {
          const ratio = contrast(v[k], v.bg);
          assert.ok(ratio >= 7, `--${k} ${v[k]} on ${v.bg}: ${ratio.toFixed(2)}`);
        }
      });

      it('card and switch text have at least 4.5:1 against their backgrounds', () => {
        const v = p();
        for (const k of ['ink', 'muted']) {
          const ratio = contrast(v[k], v.card);
          assert.ok(ratio >= 4.5, `--${k} on --card: ${ratio.toFixed(2)}`);
        }
        // Unchecked switch labels and the legend sit on the page background.
        assert.ok(contrast(v.muted, v.bg) >= 4.5);
      });

      it('focus ring, accent and card edge have at least 3:1 against the page background', () => {
        const v = p();
        for (const k of ['focus', 'accent', 'edge']) {
          const ratio = contrast(v[k], v.bg);
          assert.ok(ratio >= 3, `--${k} on --bg: ${ratio.toFixed(2)}`);
        }
        assert.ok(contrast(v.focus, v.card) >= 3, 'focus ring also against the card');
      });
    });
  }

  it('every colour in the CSS is a custom property of a look, a keyword or rgb()', () => {
    let outside = css;
    for (const re of ['(?<![\\w\\]-])body', 'body\\[data-look="b"\\]']) {
      for (const b of blocksOf(outside, re).sort((x, y) => y.from - x.from)) {
        outside = outside.slice(0, b.from) + outside.slice(b.to);
      }
    }
    assert.ok(!/#[0-9a-f]{3,6}\b/i.test(outside), 'a colour is hard-coded outside the look rules');
  });

  it('uses system colours in forced-colors mode and hides the scene (REQ-LP-16)', () => {
    const [fc] = blocksOf(css, '@media\\s*\\(forced-colors:\\s*active\\)');
    assert.ok(fc, 'forced-colors block');
    assert.match(fc.inner, /\.sprite,\s*\.page \.scene\s*\{\s*display:\s*none/);
    assert.match(fc.inner, /background:\s*Canvas/);
    assert.match(fc.inner, /color:\s*CanvasText/);
    assert.match(fc.inner, /LinkText/);
    assert.ok(!/#[0-9a-f]{3,6}\b/i.test(fc.inner));
    assert.ok(!/forced-color-adjust:\s*none/.test(css));
  });
});

describe('index.html (landing page): scene and looks (REQ-LP-11, REQ-LP-12, REQ-LP-14)', () => {
  const html = read('index.html');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, ' ');
  const symbol = html.match(/<symbol\b[\s\S]*?<\/symbol>/)[0];

  it('defines the scene once as a symbol and shows it with use', () => {
    assert.equal((html.match(/<symbol\b/g) ?? []).length, 1);
    assert.match(html, /<symbol id="scene" viewBox="0 0 800 600"/);
    // Only real markup counts: drop <style>, <script> and HTML comments first.
    const markup = html
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ');
    const uses = markup.match(/<use\b[^>]*>/g) ?? [];
    assert.ok(uses.length >= 1);
    for (const u of uses) assert.match(u, /href="#scene"/);
  });

  it('every svg is aria-hidden="true" and focusable="false"; none is labelled or a role', () => {
    const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
    assert.ok(svgs.length >= 3, 'sprite, two scenes and the card icons');
    for (const tag of svgs) {
      assert.match(tag, /\saria-hidden="true"/, tag);
      assert.match(tag, /\sfocusable="false"/, tag);
      assert.ok(!/\srole=|\saria-label|\stabindex/.test(tag), tag);
    }
  });

  it('draws the room: window with moon, mirror, shelf with cup, ghost with lantern, fog, shadows', () => {
    for (const re of [/circle cx="118" cy="78" r="30"/, /url\(#gold\)/, /url\(#glass\)/, /id="lanternhot"/, /id="lantern"/, /feGaussianBlur/, /feDropShadow/]) {
      assert.match(symbol, re);
    }
    assert.match(symbol, /var\(--fog\)/);
  });

  it('has no image, no external reference and no class selector reaching into the symbol', () => {
    assert.ok(!/<image\b|<img\b|xlink:href|<foreignObject/i.test(html));
    assert.ok(!/\sclass=/.test(symbol), 'the symbol carries no classes');
    for (const m of symbol.matchAll(/url\(([^)]*)\)/g)) assert.match(m[1], /^#[\w-]+$/);
  });

  it('switches the look through custom properties used with var() inside the symbol', () => {
    for (const k of ['wall1', 'wall2', 'ghost', 'ghost-op', 'smile', 'oh', 'cheeks', 'fog', 'float']) {
      assert.ok(symbol.includes(`var(--${k})`), `--${k} used in the symbol`);
    }
    const bodyRule = blocksOf(css, '(?<![\\w\\]-])body')[0].inner;
    const bRule = blocksOf(css, 'body\\[data-look="b"\\]')[0].inner;
    for (const k of ['wall1', 'wall2', 'ghost', 'ghost-op', 'smile', 'oh', 'cheeks', 'fog']) {
      assert.match(bodyRule, new RegExp(`--${k}:`), `look a --${k}`);
      assert.match(bRule, new RegExp(`--${k}:`), `look b --${k}`);
    }
    assert.match(html, /<body data-look="a">/, 'look a is the default in the markup');
  });

  it('look a: half-transparent ghost with an "oh" mouth; look b: smile and cheeks', () => {
    const num = (rule, k) => Number(rule.match(new RegExp(`--${k}:\\s*([\\d.]+)`))[1]);
    const a = blocksOf(css, '(?<![\\w\\]-])body')[0].inner;
    const b = blocksOf(css, 'body\\[data-look="b"\\]')[0].inner;
    assert.ok(num(a, 'ghost-op') < 1 && num(a, 'ghost-op') >= 0.5);
    assert.equal(num(a, 'oh'), 1);
    assert.equal(num(a, 'smile'), 0);
    assert.equal(num(a, 'cheeks'), 0);
    assert.ok(num(b, 'ghost-op') > num(a, 'ghost-op'));
    assert.equal(num(b, 'smile'), 1);
    assert.equal(num(b, 'oh'), 0);
    assert.ok(num(b, 'cheeks') > 0);
    assert.match(a, /--title-font:[^;]*serif/);
    assert.match(a, /--title-glow:\s*0 0 \d+px/);
    assert.match(b, /--title-font:[^;]*ui-rounded/);
  });

  it('the lantern light fades to full transparency and its rectangle is much larger than the gradient', () => {
    const grad = symbol.match(/<radialGradient id="lantern"[\s\S]*?<\/radialGradient>/)[0];
    const stops = [...grad.matchAll(/<stop offset="([\d.]+)"[^>]*stop-opacity="([\d.]+)"/g)]
      .map((m) => [Number(m[1]), Number(m[2])]);
    assert.ok(stops.length >= 4, 'several stops for a soft falloff');
    assert.deepEqual(stops[stops.length - 1], [1, 0]);
    for (let i = 1; i < stops.length; i++) assert.ok(stops[i][1] <= stops[i - 1][1], 'monotone falloff');
    const rect = symbol.match(/<rect[^>]*fill="url\(#lantern\)"[^>]*>/)[0];
    const w = Number(rect.match(/width="(\d+)"/)[1]);
    const h = Number(rect.match(/height="(\d+)"/)[1]);
    assert.ok(w >= 3000 && h >= 3000, 'the rectangle edge is far outside any screen');
    assert.ok(symbol.indexOf('url(#lantern)') > symbol.indexOf('translate(540 300)'), 'light is drawn over the shelf and cup');
  });

  it('the room extends beyond the viewBox, so the wide scene has no bars', () => {
    assert.match(symbol, /overflow="visible"/);
    const wall = symbol.match(/<rect[^>]*fill="url\(#wall\)"[^>]*>/)[0];
    assert.ok(Number(wall.match(/x="(-?\d+)"/)[1]) <= -1000);
    assert.ok(Number(wall.match(/y="(-?\d+)"/)[1]) <= -1000);
    assert.ok(Number(wall.match(/width="(\d+)"/)[1]) >= 3000);
    assert.match(symbol, /id="wall" gradientUnits="userSpaceOnUse"/);
  });

  it('narrow scene: slice, cropped, fades out at the bottom; wide scene from 900 px: meet, masked right and bottom', () => {
    assert.match(html, /class="scene scene-narrow" viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice"/);
    assert.match(html, /class="scene scene-wide" viewBox="0 0 800 600" preserveAspectRatio="xMidYMid meet"/);
    const narrow = css.match(/\.scene-narrow\s*\{([^}]*)\}/)[1];
    assert.match(narrow, /mask-image:\s*linear-gradient\(to bottom,/);
    assert.match(narrow, /-webkit-mask-image:/);
    const [wide] = blocksOf(css, '@media\\s*\\(min-width:\\s*900px\\)');
    assert.ok(wide, 'min-width: 900px block');
    const wideRule = wide.inner.match(/\.scene-wide\s*\{([^}]*)\}/)[1];
    assert.match(wideRule, /(?<!-webkit-)mask-image:\s*linear-gradient\(to right,[^;]*linear-gradient\(to bottom,/);
    assert.match(wideRule, /(?<!-webkit-)mask-composite:\s*intersect/);
    assert.match(wideRule, /-webkit-mask-composite:\s*source-in/);
    assert.match(wideRule, /height:\s*100svh/);
    assert.match(wide.inner, /grid-template-columns:\s*minmax\(0,\s*1\.35fr\)\s*minmax\(0,\s*1fr\)/);
    assert.match(wide.inner, /\.scene-narrow\s*\{\s*display:\s*none/);
    assert.match(css, /\.scene-wide\s*\{\s*display:\s*none/, 'wide scene is hidden below 900 px');
  });

  it('keeps the first screen small on a phone: scene height is capped by the viewport', () => {
    const narrow = css.match(/\.scene-narrow\s*\{([^}]*)\}/)[1];
    const clampH = [...narrow.matchAll(/height:\s*clamp\(([\d.]+)rem,\s*([\d.]+)svh,\s*([\d.]+)rem\)/g)][0];
    assert.ok(clampH, narrow);
    assert.ok(Number(clampH[2]) <= 25, 'at most a quarter of the screen height');
    // 360x640: sum of the estimated heights in design.md stays below the screen.
    const sceneAt640 = Math.min(Math.max(Number(clampH[1]) * 16, 0.22 * 640), Number(clampH[3]) * 16);
    const estimate = 12 + sceneAt640 + 41 + 92 + 62 + 224;
    assert.ok(estimate <= 600, `estimated first screen ${estimate}px of 640`);
  });
});

describe('index.html (landing page): look switch (REQ-LP-13)', () => {
  const html = read('index.html');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, ' ');
  const fieldset = html.match(/<fieldset\b[\s\S]*?<\/fieldset>/)[0];

  it('is a fieldset with the legend "Trick or treat?" and two radios in one group', () => {
    assert.equal((html.match(/<fieldset\b/g) ?? []).length, 1);
    assert.match(fieldset, /<legend>Trick or treat\?<\/legend>/);
    const radios = [...fieldset.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]);
    assert.equal(radios.length, 2);
    for (const r of radios) {
      assert.match(r, /type="radio"/);
      assert.match(r, /name="look"/);
    }
  });

  it('gives the radios the accessible names "Trick, spooky look" and "Treat, friendly look", with the visible labels Trick and Treat', () => {
    const labels = [...fieldset.matchAll(/<label>([\s\S]*?)<\/label>/g)].map((m) => m[1]);
    assert.equal(labels.length, 2);
    const visible = labels.map((l) => l.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim());
    assert.deepEqual(visible, ['Trick', 'Treat']);
    assert.match(labels[0], /value="a"[^>]*aria-label="Trick, spooky look"/);
    assert.match(labels[1], /value="b"[^>]*aria-label="Treat, friendly look"/);
    for (const [i, name] of ['Trick, spooky look', 'Treat, friendly look'].entries()) {
      assert.ok(name.startsWith(visible[i]), 'accessible name starts with the visible text');
    }
  });

  it('has look a checked in the markup and comes after both cards and before the notes', () => {
    assert.match(fieldset, /value="a"[^>]*\schecked/);
    assert.ok(!/value="b"[^>]*\schecked/.test(fieldset));
    assert.ok(html.indexOf('<fieldset') > html.indexOf('href="apps/find-by-voice/"'));
    assert.ok(html.indexOf('</fieldset>') < html.indexOf('id="offline-note"'));
  });

  it('uses native radios: no tabindex, no keydown handler, no role override', () => {
    assert.ok(!/tabindex=/.test(fieldset));
    assert.ok(!/role=/.test(fieldset));
    assert.ok(!/keydown|keyup|keypress/.test(html), 'arrow keys come from the browser');
  });

  it('labels are at least 44 px high and the focus ring is visible', () => {
    const label = css.match(/\.look label\s*\{([^}]*)\}/)[1];
    const h = label.match(/min-height:\s*(\d+)px/);
    assert.ok(h && Number(h[1]) >= 44, label);
    const ring = css.match(/\.look label:has\(input:focus-visible\)\s*\{([^}]*)\}/)?.[1] ?? '';
    const w = ring.match(/outline:\s*([\d.]+)rem\s+solid\s+var\(--focus\)/);
    assert.ok(w && Number(w[1]) >= 0.125, ring);
    assert.ok(!/outline:\s*(none|0\s*[;!}])/.test(css), 'outlines are never removed');
    const headers = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1]);
    for (const h of headers.filter((x) => x.includes(':has('))) {
      assert.ok(!h.includes(','), `a :has() rule shares no selector list (a browser without :has() would drop the whole rule): ${h.trim()}`);
    }
  });
});

describe('index.html (landing page): look logic with a fake storage (REQ-LP-13, AC-LP-13)', () => {
  const html = read('index.html');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

  /** Runs the page script against a fake document and storage. */
  function run(storage) {
    const attrs = {};
    const listeners = [];
    const radios = ['a', 'b'].map((value) => ({
      value,
      checked: value === 'a',
      addEventListener(type, fn) { listeners.push({ type, fn, radio: this }); },
    }));
    const document = {
      body: { setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] },
      querySelectorAll(sel) {
        assert.equal(sel, 'input[name="look"]');
        return radios;
      },
    };
    const window = {};
    Object.defineProperty(window, 'localStorage', {
      get() {
        if (storage === 'throws-on-access') throw new Error('SecurityError');
        return storage;
      },
    });
    vm.runInNewContext(script, { window, document });
    return { attrs, radios, listeners };
  }

  const fakeStorage = (initial) => {
    const data = new Map(initial === undefined ? [] : [['spectrekit-look', initial]]);
    return {
      data,
      getItem: (k) => (data.has(k) ? data.get(k) : null),
      setItem: (k, v) => { data.set(k, String(v)); },
    };
  };
  const throwingStorage = () => ({
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
  });
  const choose = (page, value) => {
    const r = page.radios.find((x) => x.value === value);
    for (const x of page.radios) x.checked = x === r;
    for (const l of page.listeners) if (l.radio === r) l.fn({ target: r });
  };

  it('defaults to look a when nothing is stored', () => {
    const p = run(fakeStorage());
    assert.equal(p.attrs['data-look'], 'a');
    assert.deepEqual(p.radios.map((r) => r.checked), [true, false]);
  });

  it('applies the stored look b and ticks the matching radio', () => {
    const p = run(fakeStorage('b'));
    assert.equal(p.attrs['data-look'], 'b');
    assert.deepEqual(p.radios.map((r) => r.checked), [false, true]);
  });

  it('applies look a for a stored "a" and for any other stored value', () => {
    for (const junk of ['a', '', 'B', 'c', 'null', 'undefined', '{"look":"b"}', ' b', 'b ', '1', '<script>']) {
      const p = run(fakeStorage(junk));
      assert.equal(p.attrs['data-look'], 'a', JSON.stringify(junk));
      assert.deepEqual(p.radios.map((r) => r.checked), [true, false]);
    }
  });

  it('applies look a when getItem throws, when localStorage is null and when reading the property throws', () => {
    for (const s of [throwingStorage(), null, undefined, 'throws-on-access']) {
      const p = run(s);
      assert.equal(p.attrs['data-look'], 'a', String(s));
      assert.deepEqual(p.radios.map((r) => r.checked), [true, false]);
    }
  });

  it('a change stores the look under "spectrekit-look" and nothing else', () => {
    const s = fakeStorage();
    const p = run(s);
    choose(p, 'b');
    assert.equal(p.attrs['data-look'], 'b');
    assert.deepEqual([...s.data.entries()], [['spectrekit-look', 'b']]);
    choose(p, 'a');
    assert.equal(p.attrs['data-look'], 'a');
    assert.deepEqual([...s.data.entries()], [['spectrekit-look', 'a']]);
  });

  it('the change handler does not throw when storage throws, and the look still changes', () => {
    for (const s of [throwingStorage(), null, 'throws-on-access']) {
      const p = run(s);
      assert.doesNotThrow(() => choose(p, 'b'));
      assert.equal(p.attrs['data-look'], 'b');
      assert.doesNotThrow(() => choose(p, 'a'));
      assert.equal(p.attrs['data-look'], 'a');
    }
  });

  it('listens to "change" on both radios and ignores an unchecked radio', () => {
    const s = fakeStorage();
    const p = run(s);
    assert.equal(p.listeners.length, 2);
    assert.ok(p.listeners.every((l) => l.type === 'change'));
    p.listeners[1].fn({ target: { checked: false, value: 'b' } });
    assert.equal(p.attrs['data-look'], 'a');
    assert.equal(s.data.size, 0);
  });
});

describe('index.html (landing page): buttons, focus and motion', () => {
  const html = read('index.html');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, ' ');

  it('.card is at least 3rem high with text of at least 1.25rem', () => {
    const rule = css.match(/\n\s*\.card\s*\{([^}]*)\}/)[1];
    const h = rule.match(/min-height:\s*([\d.]+)rem\s*;/);
    assert.ok(h && Number(h[1]) >= 3, rule);
    const size = rule.match(/font-size:\s*([\d.]+)rem\s*;/);
    assert.ok(size && Number(size[1]) >= 1.25, rule);
    assert.match(rule, /display:\s*flex/);
  });

  it('has a visible :focus-visible outline and never removes outlines', () => {
    const rule = css.match(/a:focus-visible\s*\{([^}]*)\}/)?.[1] ?? '';
    const width = rule.match(/outline:\s*([\d.]+)rem\s+solid\s+var\(--focus\)/);
    assert.ok(width && Number(width[1]) >= 0.125, rule); // at least 2 px
    assert.match(rule, /outline-offset:/);
    assert.ok(!/outline:\s*(none|0\s*[;!}])/.test(css));
  });

  it('keeps zoom and reading order: no maximum-scale, no positive tabindex', () => {
    assert.ok(!/maximum-scale|user-scalable/i.test(html));
    assert.ok(!/tabindex="[1-9]/.test(html));
  });

  it('has no animation or transition outside prefers-reduced-motion: no-preference', () => {
    const noPref = blocksOf(css, '@media\\s*\\(prefers-reduced-motion:\\s*no-preference\\)');
    const reduce = blocksOf(css, '@media\\s*\\(prefers-reduced-motion:\\s*reduce\\)');
    assert.equal(noPref.length, 1);
    assert.equal(reduce.length, 1);
    let rest = css;
    for (const b of [...noPref, ...reduce].sort((a, c) => c.from - a.from)) {
      rest = rest.slice(0, b.from) + rest.slice(b.to);
    }
    assert.ok(!/animation|transition|@keyframes/.test(rest), 'motion outside the media blocks');
    assert.match(reduce[0].inner, /animation:\s*none\s*!important/);
    assert.match(reduce[0].inner, /transition:\s*none\s*!important/);
  });

  it('has one animation, at least 4 s per cycle, that changes only --float (the ghost moves through transform: translateY(var(--float)))', () => {
    const [noPref] = blocksOf(css, '@media\\s*\\(prefers-reduced-motion:\\s*no-preference\\)');
    const uses = [...noPref.inner.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1]);
    assert.equal(uses.length, 1);
    const seconds = Number(uses[0].match(/([\d.]+)s\b/)[1]);
    const cycle = /\balternate\b/.test(uses[0]) ? seconds * 2 : seconds;
    assert.ok(seconds >= 4 && cycle >= 4, uses[0]);
    assert.match(uses[0], /\binfinite\b/);
    assert.equal((noPref.inner.match(/@keyframes/g) ?? []).length, 1);
    const frames = blocksOf(noPref.inner, '@keyframes\\s+[\\w-]+')[0].inner;
    const declared = [...frames.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
    assert.ok(declared.length >= 2);
    assert.ok(declared.every((d) => d === '--float'), `keyframes change only --float: ${declared}`);
    assert.match(css, /@property --float\s*\{[^}]*syntax:\s*"<length>"/);
    assert.match(html, /style="transform: translateY\(var\(--float\)\)"/);
  });

  it('the reduce rule covers every element and pseudo-element and disables animation and transition', () => {
    const [reduce] = blocksOf(css, '@media\\s*\\(prefers-reduced-motion:\\s*reduce\\)');
    assert.match(reduce.inner, /\*,\s*\*::before,\s*\*::after\s*\{/);
    assert.match(reduce.inner, /animation:\s*none\s*!important/);
    assert.match(reduce.inner, /transition:\s*none\s*!important/);
    assert.ok(!/animation-play-state|scroll-behavior/.test(css));
  });
});

describe('favicon on all three pages (REQ-LP-10)', () => {
  const PAGES = ['index.html', 'apps/haunted-mirror/index.html', 'apps/find-by-voice/index.html'];

  for (const page of PAGES) {
    it(`${page} declares one icon, and its href is a data: SVG with no http(s) URL`, () => {
      const html = read(page);
      const icons = [...html.matchAll(/<link\s[^>]*rel="icon"[^>]*>/g)].map((m) => m[0]);
      assert.equal(icons.length, 1, 'exactly one <link rel="icon">');
      const href = icons[0].match(/href="([^"]*)"/)?.[1];
      assert.ok(href, 'has an href');
      assert.match(href, /^data:image\/svg\+xml,/);
      assert.ok(!/https?:/i.test(href), 'no literal URL in the data URI');
      assert.ok(!/\/\//.test(href));

      // Decode and check what the browser will parse.
      const svg = decodeURIComponent(href.slice(href.indexOf(',') + 1));
      assert.match(svg, /^<svg /);
      assert.ok(svg.includes("xmlns='http://www.w3.org/2000/svg'"), 'SVG namespace present after decoding');
      assert.ok(!/<text\b/.test(svg), 'no text');
      const colours = new Set((svg.match(/#[0-9a-f]{6}\b/gi) ?? []).map((c) => c.toLowerCase()));
      assert.equal(colours.size, 2, [...colours].join(','));
      const urls = svg.match(/https?:\/\/[^\s'"<>]+/g) ?? [];
      assert.deepEqual(urls, ['http://www.w3.org/2000/svg'], 'the only URL is the SVG namespace');
    });
  }

  it('all three pages use the same icon', () => {
    const hrefs = PAGES.map((p) => read(p).match(/<link\s[^>]*rel="icon"[^>]*href="([^"]*)"/)[1]);
    assert.equal(new Set(hrefs).size, 1);
  });
});
