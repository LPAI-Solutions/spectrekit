/**
 * tests/subpath.test.js
 *
 * GitHub Pages serves a project site under a sub-path
 * (https://<user>.github.io/<repo>/). A path with a leading "/" would then
 * point to https://<user>.github.io/ and miss the site. This test scans
 * apps/, kit/ and the landing page for root-absolute paths, checks the
 * import specifiers, and resolves both shell manifests under a sub-path.
 *
 * One exception, documented: LOCAL_MODEL_PREFIX in kit/net/model-env.js is a
 * sentinel that the fetch wrapper answers with a synthetic 404 before any
 * network access. It is never requested from a server, so the sub-path does
 * not matter.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';

import { LOCAL_MODEL_PREFIX } from '../kit/net/model-env.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSIONS = new Set(['.js', '.mjs', '.html', '.css', '.json']);

/** Root-absolute strings that are allowed: [file, exact text]. */
const ALLOWED = [
  ['kit/net/model-env.js', '/__spectrekit_no_local_models__/'],
];

function walk(dir, out = []) {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out);
    else if (EXTENSIONS.has(extname(name))) out.push(rel);
  }
  return out;
}

const FILES = [...walk('apps'), ...walk('kit'), 'index.html'];

function stripComments(file, src) {
  const ext = extname(file);
  if (ext === '.html') return src.replace(/<!--[\s\S]*?-->/g, ' ');
  if (ext === '.css') return src.replace(/\/\*[\s\S]*?\*\//g, ' ');
  if (ext === '.js' || ext === '.mjs') {
    return src
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:\w'"`\\/])\/\/.*$/gm, '$1');
  }
  return src;
}

/** A quote or url( followed by "/" and a path character, or by "//" (protocol-relative). */
const ROOT_ABSOLUTE = /(?:["'`]|url\(\s*["']?)\/{1,2}[\w.$-]/g;

describe('root-absolute path scan', () => {
  it('scans a useful set of files', () => {
    for (const f of [
      'apps/haunted-mirror/main.js', 'apps/haunted-mirror/sw.js',
      'apps/haunted-mirror/shell-manifest.json', 'apps/haunted-mirror/index.html',
      'apps/find-by-voice/main.js', 'apps/find-by-voice/sw.js',
      'apps/find-by-voice/shell-manifest.json', 'apps/find-by-voice/styles.css',
      'kit/offline/sw.js', 'kit/boot.js', 'kit/net/model-env.js', 'index.html',
    ]) {
      assert.ok(FILES.includes(f), f);
    }
  });

  it('the scanner finds root-absolute paths (self-check)', () => {
    for (const bad of [`fetch('/x.json')`, `src="/a/b.js"`, `url(/f.woff)`, `url("/f.woff")`,
      'new URL(`/${x}`)', `import('/kit/a.js')`, `href='//cdn.example/x'`]) {
      assert.ok(new RegExp(ROOT_ABSOLUTE.source).test(bad), bad);
    }
    for (const ok of [`fetch('./x.json')`, `'../../kit/a.js'`, `src="main.js"`, `split('/')`,
      `'a/b'`, `'https://huggingface.co'`]) {
      assert.ok(!new RegExp(ROOT_ABSOLUTE.source).test(ok), ok);
    }
  });

  it('apps/, kit/ and index.html contain no root-absolute path', () => {
    const found = [];
    for (const file of FILES) {
      let src = stripComments(file, readFileSync(join(ROOT, file), 'utf8'));
      for (const [f, text] of ALLOWED) {
        if (f === file) src = src.split(text).join('');
      }
      for (const m of src.matchAll(ROOT_ABSOLUTE)) {
        const line = src.slice(0, m.index).split('\n').length;
        found.push(`${file} (near line ${line} of the comment-free text): ${m[0]}`);
      }
    }
    assert.deepEqual(found, []);
  });

  it('the one documented exception is the sentinel and nothing else', () => {
    assert.equal(LOCAL_MODEL_PREFIX, ALLOWED[0][1]);
    assert.equal(ALLOWED.length, 1);
  });
});

describe('import specifiers and self-hosted paths are relative', () => {
  const jsFiles = FILES.filter((f) => /\.m?js$/.test(f));
  /** Index after a template literal that starts at src[i] (a backtick). */
  function skipTemplate(src, i) {
    i++;
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') i += 2;
      else if (c === '`') return i + 1;
      else if (c === '$' && src[i + 1] === '{') {
        i += 2;
        let depth = 1;
        while (i < src.length && depth > 0) {
          const d = src[i];
          if (d === '`') i = skipTemplate(src, i);
          else if (d === "'" || d === '"') i = skipString(src, i);
          else {
            if (d === '{') depth++;
            else if (d === '}') depth--;
            i++;
          }
        }
      } else i++;
    }
    return i;
  }

  /** Index after a quoted string that starts at src[i]. */
  function skipString(src, i) {
    const q = src[i++];
    while (i < src.length && src[i] !== q && src[i] !== '\n') {
      i += src[i] === '\\' ? 2 : 1;
    }
    return i + 1;
  }

  /** Split JavaScript into words, string literals and punctuation. Comments, template literals and regex literals are dropped. */
  function tokenize(src) {
    const tokens = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '/' && src[i + 1] === '/') {
        while (i < src.length && src[i] !== '\n') i++;
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        i = end === -1 ? src.length : end + 2;
        continue;
      }
      if (c === "'" || c === '"') {
        const end = skipString(src, i);
        tokens.push({ t: 'str', v: src.slice(i + 1, end - 1) });
        i = end;
        continue;
      }
      if (c === '`') { i = skipTemplate(src, i); tokens.push({ t: 'tpl' }); continue; }
      if (c === '/') {
        const prev = tokens[tokens.length - 1];
        const isDivision = prev && (
          (prev.t === 'word' && !/^(return|typeof|case|in|of|delete|void|throw|new|else|do)$/.test(prev.v)) ||
          prev.t === 'str' || prev.t === 'tpl' ||
          (prev.t === 'punct' && ')]}'.includes(prev.v)));
        if (!isDivision) { // regex literal
          let inClass = false;
          i++;
          while (i < src.length && src[i] !== '\n' && (inClass || src[i] !== '/')) {
            if (src[i] === '\\') i++;
            else if (src[i] === '[') inClass = true;
            else if (src[i] === ']') inClass = false;
            i++;
          }
          i++;
          while (/[a-z]/i.test(src[i] || '')) i++;
          tokens.push({ t: 'regex' });
          continue;
        }
      }
      const word = /^[\w$]+/.exec(src.slice(i, i + 64));
      if (word) {
        tokens.push({ t: 'word', v: word[0] });
        i += word[0].length;
        continue;
      }
      tokens.push({ t: 'punct', v: c });
      i++;
    }
    return tokens;
  }

  /**
   * Specifiers of real import statements: `from '...'`, `import '...'` and
   * `import('...')`. The word "from" or "import" inside a string, comment
   * or regex is not a statement and is ignored.
   */
  function importSpecifiers(src) {
    const tokens = tokenize(src);
    const out = [];
    tokens.forEach((tok, k) => {
      if (tok.t !== 'word') return;
      const prev = tokens[k - 1];
      if (prev && prev.t === 'punct' && prev.v === '.') return; // property, e.g. x.from
      const next = tokens[k + 1];
      const next2 = tokens[k + 2];
      if (tok.v === 'from' && next && next.t === 'str') out.push(next.v);
      else if (tok.v === 'import') {
        if (next && next.t === 'str') out.push(next.v);
        else if (next && next.v === '(' && next2 && next2.t === 'str') out.push(next2.v);
      }
    });
    return out;
  }

  it('the import scanner finds real imports and ignores look-alike text', () => {
    assert.deepEqual(importSpecifiers(`import a from './a.js';`), ['./a.js']);
    assert.deepEqual(importSpecifiers(`import {a, b} from "../b.js"\nexport * from './c.js';`),
      ['../b.js', './c.js']);
    assert.deepEqual(importSpecifiers(`import './side.js';`), ['./side.js']);
    assert.deepEqual(importSpecifiers(`const m = await import('./d.js');`), ['./d.js']);
    assert.deepEqual(importSpecifiers(`import x from 'lodash';`), ['lodash']);
    assert.deepEqual(importSpecifiers(`import y from '/abs.js';`), ['/abs.js']);
    assert.deepEqual(importSpecifiers(`import('https://x.example/m.js')`), ['https://x.example/m.js']);
    // false positives: the word "from" or "import" in a word list, comment, string or regex
    assert.deepEqual(importSpecifiers(`const W = ['fox', 'from', 'get', 'import', 'go'];`), []);
    assert.deepEqual(importSpecifiers(`const W = ["from", ", ", 'import', ' x'];`), []);
    assert.deepEqual(importSpecifiers(`// import x from 'y'\n/* import 'z' */ const a = 1;`), []);
    assert.deepEqual(importSpecifiers(`const s = "import 'x'"; const t = \`from 'y'\`;`), []);
    assert.deepEqual(importSpecifiers(`const r = /from'|import"/g; const u = import.meta.url;`), []);
    assert.deepEqual(importSpecifiers(`x.from('a'); const o = { from: 'b' };`), []);
  });

  it('every static and dynamic import in apps/ and kit/ starts with ./ or ../', () => {
    for (const file of jsFiles) {
      const src = readFileSync(join(ROOT, file), 'utf8');
      for (const spec of importSpecifiers(src)) {
        assert.match(spec, /^\.\.?\//, `${file}: import "${spec}"`);
      }
    }
  });

  it('both apps load transformers.js and the WASM files relative to the module', () => {
    for (const app of ['haunted-mirror', 'find-by-voice']) {
      const src = readFileSync(join(ROOT, 'apps', app, 'main.js'), 'utf8');
      assert.ok(src.includes(`'../../vendor/transformers.js/transformers.module.js'`), app);
      assert.ok(src.includes(`new URL('../../onnx-wasm/', import.meta.url)`), app);
    }
  });

  it('both sw.js files import the kit worker relatively', () => {
    for (const app of ['haunted-mirror', 'find-by-voice']) {
      const src = readFileSync(join(ROOT, 'apps', app, 'sw.js'), 'utf8');
      assert.ok(src.includes(`import '../../kit/offline/sw.js';`), app);
    }
  });
});

describe('shell manifests resolve under a sub-path', () => {
  const SITE_FOLDERS = new Set(['apps', 'kit', 'vendor', 'onnx-wasm']);
  const BUILD_OUTPUT = ['vendor/', 'onnx-wasm/']; // made by npm run vendor, not committed

  for (const app of ['haunted-mirror', 'find-by-voice']) {
    it(`${app}: every entry is relative, stays inside the site and exists`, () => {
      const manifest = JSON.parse(
        readFileSync(join(ROOT, 'apps', app, 'shell-manifest.json'), 'utf8'),
      );
      const base = `https://user.github.io/repo/apps/${app}/sw.js`;
      assert.ok(manifest.shellUrls.length > 0);
      for (const entry of manifest.shellUrls) {
        assert.ok(!entry.startsWith('/'), `root-absolute: ${entry}`);
        assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(entry), `has a scheme: ${entry}`);

        const url = new URL(entry, base);
        assert.equal(url.origin, 'https://user.github.io', entry);
        assert.ok(url.pathname.startsWith('/repo/'), `leaves the project path: ${entry}`);
        const rel = url.pathname.slice('/repo/'.length);
        assert.ok(SITE_FOLDERS.has(rel.split('/')[0]), `not in a site folder: ${entry}`);

        if (rel.endsWith('/') || BUILD_OUTPUT.some((p) => rel.startsWith(p))) continue;
        assert.ok(existsSync(join(ROOT, rel)), `missing file: ${rel}`);
      }
    });
  }
});
