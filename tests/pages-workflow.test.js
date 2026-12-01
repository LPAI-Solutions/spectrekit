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
    assert.match(byName['Haunted Mirror: says what is in front of the camera'], /href="apps\/haunted-mirror\/"/);
    assert.match(byName['Find by Voice: finds an object you name'], /href="apps\/find-by-voice\/"/);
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
