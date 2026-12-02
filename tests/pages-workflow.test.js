/**
 * tests/pages-workflow.test.js
 *
 * The GitHub Pages workflow and the landing page (index.html at the root).
 * The workflow is checked as text (no YAML parser, no new dependency).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

  it('copies only index.html, apps, kit, vendor and onnx-wasm into _site', () => {
    const copies = lines.filter((l) => /^\s*cp\s/.test(l)).map((l) => l.trim());
    const sources = copies.map((l) => l.split(/\s+/).filter((t) => !t.startsWith('-') && t !== 'cp'));
    assert.deepEqual(
      sources.map((s) => s[0]).sort(),
      ['apps', 'index.html', 'kit', 'onnx-wasm', 'vendor'],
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
    assert.ok(text.includes('about 32 MB for the speech model of Find by Voice'));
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

  it('has no positive tabindex, no script, and no external CSS, JS, fonts or images', () => {
    assert.ok(!/tabindex="[1-9]/.test(html));
    assert.ok(!/<script/i.test(html));
    assert.ok(!/<link[^>]+rel="stylesheet"/i.test(html));
    assert.ok(!/<(img|iframe|object|embed|source|video|audio)\b/i.test(html));
    assert.ok(!/@import|@font-face|url\(/i.test(html));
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
    for (const i of [hm, fv]) assert.match(links[i], /class="button"/);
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

  it('has exactly one inline SVG, decorative or labelled', () => {
    const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
    assert.equal(svgs.length, 1);
    const tag = svgs[0];
    if (/aria-hidden="true"/.test(tag)) {
      assert.ok(!/role="img"/.test(tag));
    } else {
      assert.match(tag, /role="img"/);
      assert.match(tag, /aria-label="[^"]+"/);
    }
    assert.match(tag, /viewBox="/, 'scales through its viewBox');
    assert.ok(!/\s(width|height)="/.test(tag), 'size comes from CSS, not fixed attributes');
  });

  it('draws the picture in at most three colours of the palette', () => {
    const svg = html.match(/<svg\b[\s\S]*?<\/svg>/)[0];
    assert.ok(!/#[0-9a-f]{3,6}\b/i.test(svg), 'colours come from CSS custom properties');
    const props = new Set(
      [...html.replace(/<svg[\s\S]*?<\/svg>/, '').matchAll(/\.ghost[^{]*\{[^}]*var\(--([\w-]+)\)/g)].map((m) => m[1]),
    );
    assert.ok(props.size >= 1 && props.size <= 3, [...props].join(','));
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

  it('has no script, no external stylesheet, no web font and no image element', () => {
    assert.ok(!/<script/i.test(html));
    assert.ok(!/<link[^>]+rel="stylesheet"/i.test(html));
    assert.ok(!/@font-face|@import|url\(/i.test(html));
    assert.ok(!/<(img|picture|iframe|object|embed|source|video|audio)\b/i.test(html));
    assert.equal((html.match(/<style>/g) ?? []).length, 1);
  });
});

describe('index.html (landing page): colours and contrast (REQ-LP-6)', () => {
  const html = read('index.html');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, ' ');

  const dark = varsOf(braceBlock(css, css.indexOf('{', css.search(/:root\s*\{/))));
  const lightBlock = blocksOf(css, '@media\\s*\\(prefers-color-scheme:\\s*light\\)');
  const light = { ...dark, ...varsOf(lightBlock[0]?.inner ?? '') };

  it('declares a dark default and a light scheme with their own colours', () => {
    assert.equal(lightBlock.length, 1);
    for (const k of ['bg', 'text', 'muted', 'button-bg', 'button-text', 'button-hover-bg', 'link', 'focus']) {
      assert.ok(dark[k], `dark --${k}`);
    }
    assert.notEqual(dark.bg, light.bg);
    assert.ok(luminance(dark.bg) < 0.02, 'dark background is near-black');
    assert.ok(luminance(light.bg) > 0.8, 'light background is light');
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(dark.bg.slice(i, i + 2), 16));
    assert.ok(b > r && b > g, 'dark background leans purple');
  });

  for (const [name, p] of [['dark', () => dark], ['light', () => light]]) {
    describe(`${name} palette`, () => {
      it('body text, muted text and link have at least 7:1 against the background', () => {
        const v = p();
        for (const k of ['text', 'muted', 'link']) {
          const ratio = contrast(v[k], v.bg);
          assert.ok(ratio >= 7, `--${k} ${v[k]} on ${v.bg}: ${ratio.toFixed(2)}`);
        }
      });

      it('button text has at least 4.5:1 against the button, also on hover', () => {
        const v = p();
        for (const k of ['button-bg', 'button-hover-bg']) {
          const ratio = contrast(v['button-text'], v[k]);
          assert.ok(ratio >= 4.5, `button text on --${k}: ${ratio.toFixed(2)}`);
        }
      });

      it('button, focus ring and ghost have at least 3:1 against the background', () => {
        const v = p();
        for (const k of ['button-bg', 'focus', 'ghost']) {
          const ratio = contrast(v[k], v.bg);
          assert.ok(ratio >= 3, `--${k} on --bg: ${ratio.toFixed(2)}`);
        }
      });
    });
  }

  it('the button background is pumpkin orange in the dark palette', () => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(dark['button-bg'].slice(i, i + 2), 16));
    assert.ok(r > 200 && g > 90 && g < 180 && b < 80, dark['button-bg']);
  });

  it('every colour in the style block is a custom property or a hex in :root', () => {
    const outside = css.replace(/:root\s*\{[^}]*\}/g, '');
    assert.ok(!/#[0-9a-f]{3,6}\b/i.test(outside), 'a colour is hard-coded outside the custom properties');
  });
});

describe('index.html (landing page): buttons, focus and motion', () => {
  const html = read('index.html');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, ' ');

  it('.button is at least 3rem high with text of at least 1.25rem', () => {
    const rule = css.match(/\n\s*\.button\s*\{([^}]*)\}/)[1];
    assert.match(rule, /min-height:\s*3rem\s*;/);
    const size = rule.match(/font-size:\s*([\d.]+)rem\s*;/);
    assert.ok(size && Number(size[1]) >= 1.25, rule);
    assert.match(rule, /display:\s*block/);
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

  it('has one animation, at least 3 s per cycle, moving only with transform', () => {
    const [noPref] = blocksOf(css, '@media\\s*\\(prefers-reduced-motion:\\s*no-preference\\)');
    const uses = [...noPref.inner.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1]);
    assert.equal(uses.length, 1);
    const seconds = Number(uses[0].match(/([\d.]+)s\b/)[1]);
    assert.ok(seconds >= 3, uses[0]);
    assert.equal((noPref.inner.match(/@keyframes/g) ?? []).length, 1);
    const frames = blocksOf(noPref.inner, '@keyframes\\s+[\\w-]+')[0].inner;
    assert.match(frames, /transform:/);
    assert.ok(!/opacity|color|background|filter|visibility/.test(frames), 'no flashing properties');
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
