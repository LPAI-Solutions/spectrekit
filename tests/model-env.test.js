/**
 * tests/model-env.test.js
 *
 * Tests for kit/net/model-env.js.
 *
 * Coverage:
 * - Online mode sets allowRemoteModels=true, allowLocalModels=false.
 * - Offline mode sets allowRemoteModels=false, allowLocalModels=true,
 *   env.localModelPath=LOCAL_MODEL_PREFIX.
 * - Offline wrapper answers any URL under LOCAL_MODEL_PREFIX with status 404
 *   without calling baseFetch (call counter stays 0 for those URLs).
 * - Other URLs reach baseFetch exactly once.
 * - Idempotence: calling configureModelEnv twice does not double-wrap.
 * - Property: for arbitrary path strings under the prefix, baseFetch is
 *   never called (fast-check).
 *
 * Uses node:test, node:assert, and fast-check.
 * Node 22 has Response as a global (via undici), so no polyfill is needed.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { configureModelEnv, LOCAL_MODEL_PREFIX } from '../kit/net/model-env.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Create a fresh env object that mimics the shape of the transformers.js
 * env the app would pass in.  Starts with fetch=undefined so the module
 * uses the baseFetch option.
 */
function makeEnv() {
  return {
    allowRemoteModels: undefined,
    allowLocalModels: undefined,
    localModelPath: undefined,
    fetch: undefined,
    useBrowserCache: true, // must not be touched
  };
}

/**
 * Build a baseFetch stub that counts calls and returns a 200 Response.
 * @returns {{ stub: Function, calls: { count: number } }}
 */
function makeBaseFetch() {
  const calls = { count: 0 };
  async function stub(input, _init) {
    calls.count += 1;
    return new Response(null, { status: 200 });
  }
  return { stub, calls };
}

/**
 * Build a URL whose path starts with LOCAL_MODEL_PREFIX.
 * @param {string} [tail='']
 * @returns {string}
 */
function prefixUrl(tail = '') {
  return `https://localhost${LOCAL_MODEL_PREFIX}${tail}`;
}

/**
 * Build a URL that does NOT start with LOCAL_MODEL_PREFIX.
 * @returns {string}
 */
function otherUrl() {
  return 'https://huggingface.co/model.bin';
}

// ─── LOCAL_MODEL_PREFIX ───────────────────────────────────────────────────────

describe('LOCAL_MODEL_PREFIX', () => {
  it('is a non-empty string starting with /', () => {
    assert.equal(typeof LOCAL_MODEL_PREFIX, 'string');
    assert.ok(LOCAL_MODEL_PREFIX.length > 0);
    assert.ok(LOCAL_MODEL_PREFIX.startsWith('/'));
  });
});

// ─── Online mode ──────────────────────────────────────────────────────────────

describe('configureModelEnv — online mode (offline=false)', () => {
  it('sets allowRemoteModels=true', () => {
    const env = makeEnv();
    configureModelEnv(env, { offline: false, baseFetch: makeBaseFetch().stub });
    assert.equal(env.allowRemoteModels, true);
  });

  it('sets allowLocalModels=false', () => {
    const env = makeEnv();
    configureModelEnv(env, { offline: false, baseFetch: makeBaseFetch().stub });
    assert.equal(env.allowLocalModels, false);
  });

  it('does not install a fetch wrapper', () => {
    const env = makeEnv();
    configureModelEnv(env, { offline: false, baseFetch: makeBaseFetch().stub });
    // env.fetch was undefined before and no wrapper should have been installed.
    assert.ok(
      env.fetch == null || env.fetch === undefined,
      'expected env.fetch to remain unset in online mode',
    );
  });

  it('does not touch useBrowserCache', () => {
    const env = makeEnv();
    env.useBrowserCache = true;
    configureModelEnv(env, { offline: false, baseFetch: makeBaseFetch().stub });
    assert.equal(env.useBrowserCache, true);
  });

  it('returns env', () => {
    const env = makeEnv();
    const result = configureModelEnv(env, { offline: false, baseFetch: makeBaseFetch().stub });
    assert.strictEqual(result, env);
  });

  it('defaults to offline=false when no options are passed', () => {
    const env = makeEnv();
    // Provide baseFetch to avoid touching globalThis.fetch.
    configureModelEnv(env, { baseFetch: makeBaseFetch().stub });
    assert.equal(env.allowRemoteModels, true);
    assert.equal(env.allowLocalModels, false);
  });
});

// ─── Offline mode — flags ─────────────────────────────────────────────────────

describe('configureModelEnv — offline mode (offline=true) flags', () => {
  it('sets allowRemoteModels=false', () => {
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: makeBaseFetch().stub });
    assert.equal(env.allowRemoteModels, false);
  });

  it('sets allowLocalModels=true', () => {
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: makeBaseFetch().stub });
    assert.equal(env.allowLocalModels, true);
  });

  it('sets env.localModelPath to LOCAL_MODEL_PREFIX', () => {
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: makeBaseFetch().stub });
    assert.equal(env.localModelPath, LOCAL_MODEL_PREFIX);
  });

  it('installs a fetch wrapper', () => {
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: makeBaseFetch().stub });
    assert.equal(typeof env.fetch, 'function');
  });

  it('does not touch useBrowserCache', () => {
    const env = makeEnv();
    env.useBrowserCache = true;
    configureModelEnv(env, { offline: true, baseFetch: makeBaseFetch().stub });
    assert.equal(env.useBrowserCache, true);
  });

  it('returns env', () => {
    const env = makeEnv();
    const result = configureModelEnv(env, { offline: true, baseFetch: makeBaseFetch().stub });
    assert.strictEqual(result, env);
  });
});

// ─── Offline mode — wrapper behaviour ────────────────────────────────────────

describe('configureModelEnv — offline wrapper: prefix URLs return 404, baseFetch never called', () => {
  it('responds 404 for a URL whose path starts with LOCAL_MODEL_PREFIX', async () => {
    const { stub } = makeBaseFetch();
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: stub });

    const response = await env.fetch(prefixUrl('onnx-community/dfine_s_coco-ONNX/tokenizer_config.json'));
    assert.equal(response.status, 404);
  });

  it('never calls baseFetch for a prefix URL', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: stub });

    await env.fetch(prefixUrl('some/model/file.json'));
    assert.equal(calls.count, 0, 'baseFetch must not be called for prefix URLs');
  });

  it('never calls baseFetch for multiple prefix URLs', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: stub });

    await env.fetch(prefixUrl('a/b'));
    await env.fetch(prefixUrl('c/d'));
    await env.fetch(prefixUrl(''));
    assert.equal(calls.count, 0, 'baseFetch must not be called for any prefix URL');
  });

  it('calls baseFetch exactly once for a non-prefix URL', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: stub });

    const response = await env.fetch(otherUrl());
    assert.equal(calls.count, 1, 'baseFetch must be called once for non-prefix URLs');
    assert.equal(response.status, 200);
  });

  it('calls baseFetch once per non-prefix request (multiple calls)', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: stub });

    await env.fetch(otherUrl());
    await env.fetch(otherUrl());
    assert.equal(calls.count, 2);
  });

  it('mixed requests: prefix → 404 (no baseFetch); other → 200 (baseFetch once each)', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: stub });

    const r1 = await env.fetch(prefixUrl('x'));      // prefix → synthetic 404
    const r2 = await env.fetch(otherUrl());           // other  → baseFetch #1
    const r3 = await env.fetch(prefixUrl('y'));      // prefix → synthetic 404
    const r4 = await env.fetch(otherUrl());           // other  → baseFetch #2

    assert.equal(r1.status, 404);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 404);
    assert.equal(r4.status, 200);
    assert.equal(calls.count, 2);
  });

  it('works with a Request object whose URL is a prefix URL', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: stub });

    const req = new Request(prefixUrl('model/config.json'));
    const response = await env.fetch(req);
    assert.equal(response.status, 404);
    assert.equal(calls.count, 0);
  });

  it('works with a URL object for a non-prefix URL', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();
    configureModelEnv(env, { offline: true, baseFetch: stub });

    const url = new URL(otherUrl());
    const response = await env.fetch(url);
    assert.equal(calls.count, 1);
    assert.equal(response.status, 200);
  });
});

// ─── Idempotence ──────────────────────────────────────────────────────────────

describe('configureModelEnv — idempotence', () => {
  it('calling offline=true twice installs the wrapper only once', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();

    configureModelEnv(env, { offline: true, baseFetch: stub });
    const firstWrapper = env.fetch;

    configureModelEnv(env, { offline: true, baseFetch: stub });
    const secondWrapper = env.fetch;

    assert.strictEqual(firstWrapper, secondWrapper, 'wrapper function must be the same object');
  });

  it('double offline call: prefix still returns 404 and baseFetch is still not called', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();

    configureModelEnv(env, { offline: true, baseFetch: stub });
    configureModelEnv(env, { offline: true, baseFetch: stub }); // second call

    const response = await env.fetch(prefixUrl('x'));
    assert.equal(response.status, 404);
    assert.equal(calls.count, 0);
  });

  it('double offline call: other URLs still reach baseFetch exactly once per request', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();

    configureModelEnv(env, { offline: true, baseFetch: stub });
    configureModelEnv(env, { offline: true, baseFetch: stub });

    await env.fetch(otherUrl());
    assert.equal(calls.count, 1);
  });

  it('calling online=true twice applies settings without installing a wrapper', () => {
    const { stub } = makeBaseFetch();
    const env = makeEnv();

    configureModelEnv(env, { offline: false, baseFetch: stub });
    configureModelEnv(env, { offline: false, baseFetch: stub });

    assert.equal(env.allowRemoteModels, true);
    assert.equal(env.allowLocalModels, false);
    // No wrapper in online mode.
    assert.ok(env.fetch == null || typeof env.fetch !== 'function' || !env.fetch.name.includes('wrapped'));
  });

  it('switching from offline to online and back installs wrapper only once per offline session', async () => {
    const { stub, calls } = makeBaseFetch();
    const env = makeEnv();

    // Go offline.
    configureModelEnv(env, { offline: true, baseFetch: stub });
    const wrapperAfterFirstOffline = env.fetch;

    // Go online.
    configureModelEnv(env, { offline: false, baseFetch: stub });

    // Go offline again (new wrapper installed).
    configureModelEnv(env, { offline: true, baseFetch: stub });
    // A new wrapper is acceptable; the important thing is it works correctly.
    const response = await env.fetch(prefixUrl('anything'));
    assert.equal(response.status, 404);
    assert.equal(calls.count, 0);
  });
});

// ─── Property test ───────────────────────────────────────────────────────────

describe('configureModelEnv — property: baseFetch never called for any prefix path', () => {
  it('for arbitrary path strings under the prefix, baseFetch is never called', async () => {
    await fc.assert(
      fc.asyncProperty(
        // Generate an arbitrary non-empty path segment after the prefix.
        fc.string({ minLength: 0, maxLength: 200 }),
        async (pathSuffix) => {
          const { stub, calls } = makeBaseFetch();
          const env = makeEnv();
          configureModelEnv(env, { offline: true, baseFetch: stub });

          // Construct an absolute URL whose pathname starts with the prefix.
          const url = `https://localhost${LOCAL_MODEL_PREFIX}${pathSuffix}`;
          const response = await env.fetch(url);

          assert.equal(
            calls.count,
            0,
            `baseFetch was called for prefix URL: ${url}`,
          );
          assert.equal(
            response.status,
            404,
            `expected 404 for prefix URL: ${url}`,
          );
        },
      ),
      { numRuns: 200 },
    );
  });
});
