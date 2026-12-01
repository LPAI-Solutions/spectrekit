/**
 * tests/net-cache-hits.test.js
 *
 * Finding F11: the network counter must count real network requests only,
 * not answers that the service worker serves from the offline shell cache.
 *
 * REQ-39, AC-49 – AC-52, P-15.
 *
 * The worker marks a cached answer with the header x-spectrekit-from-cache
 * (kit/offline/sw-core.js, markFromCache); kit/net/index.js skips marked
 * responses and returns them unchanged.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { install, getTotals, reset, FROM_CACHE_HEADER } from '../kit/net/index.js';
import {
  handleFetch,
  markFromCache,
  FROM_CACHE_HEADER as SW_HEADER,
} from '../kit/offline/sw-core.js';

// ─── Setup: a stub base fetch under the installed wrapper ───────────────────

/** @type {((url: string) => Response | Promise<Response>) | null} */
let _stub = null;

globalThis.fetch = async function baseFetch(input) {
  const url = typeof input === 'string' ? input : input.url;
  if (!_stub) throw new Error('No stub registered');
  return _stub(url);
};
install();
const wrappedFetch = globalThis.fetch;

const flush = () => new Promise((resolve) => setImmediate(resolve));

const ORIGIN = 'http://localhost:8080';
const WASM = `${ORIGIN}/onnx-wasm/ort-wasm-simd-threaded.asyncify.wasm`;
const MODEL = 'https://huggingface.co/model.bin';

const networkResponse = (bytes) =>
  new Response('n', { status: 200, headers: { 'content-length': String(bytes) } });
const cachedResponse = (bytes) =>
  markFromCache(
    new Response('c', { status: 200, headers: { 'content-length': String(bytes) } }),
  );

/** Fake CacheStorage holding the given url → body entries. */
function fakeCaches(entries) {
  return {
    open: async () => ({
      match: async (url) => (url in entries ? new Response(entries[url]) : undefined),
      put: async () => {},
    }),
  };
}

beforeEach(() => reset());

// ─── Header contract ────────────────────────────────────────────────────────

describe('FROM_CACHE_HEADER', () => {
  it('is the same string in kit/net and kit/offline', () => {
    assert.equal(FROM_CACHE_HEADER, SW_HEADER);
    assert.equal(FROM_CACHE_HEADER, 'x-spectrekit-from-cache');
  });
});

describe('markFromCache', () => {
  it('keeps status, status text, headers and body, and adds the mark', async () => {
    const original = new Response('hello', {
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/wasm', 'content-length': '5' },
    });
    const marked = markFromCache(original);
    assert.equal(marked.status, 200);
    assert.equal(marked.statusText, 'OK');
    assert.equal(marked.headers.get('content-type'), 'application/wasm');
    assert.equal(marked.headers.get('content-length'), '5');
    assert.equal(marked.headers.get(FROM_CACHE_HEADER), '1');
    assert.equal(await marked.text(), 'hello');
  });
});

// ─── Counter behaviour ──────────────────────────────────────────────────────

describe('kit/net — cache hits (F11, AC-49 – AC-52)', () => {
  it('AC-49: a cache hit is not counted (request count and bytes unchanged)', async () => {
    _stub = () => cachedResponse(26861777);
    await wrappedFetch(WASM);
    await flush();
    const totals = getTotals();
    assert.equal(totals.requestCount, 0);
    assert.equal(totals.totalBytes, 0);
    assert.deepEqual(totals.byOrigin, {});
    assert.equal(totals.violations, 0);
  });

  it('AC-50: a network answer is still counted with its bytes', async () => {
    _stub = () => networkResponse(1234);
    await wrappedFetch(MODEL);
    await flush();
    const totals = getTotals();
    assert.equal(totals.requestCount, 1);
    assert.equal(totals.totalBytes, 1234);
    assert.equal(totals.byOrigin['https://huggingface.co'], 1234);
  });

  it('AC-51: a shell-cache miss that goes to the network is counted; a hit is not', async () => {
    const shellUrls = [WASM];
    const caches = fakeCaches({ [WASM]: 'wasm-bytes' });
    const networkFetch = async () =>
      new Response('from-network', { status: 200, headers: { 'content-length': '12' } });

    // Same code path as the worker: hit → marked; miss → network, unmarked.
    _stub = (url) =>
      handleFetch({
        caches,
        request: { url },
        fetchImpl: networkFetch,
        name: 'spectrekit-shell-v2',
        shellUrls: [...shellUrls, `${ORIGIN}/missing.js`],
        origin: ORIGIN,
      });

    const hit = await wrappedFetch(WASM);
    assert.equal(hit.headers.get(FROM_CACHE_HEADER), '1');
    await flush();
    assert.equal(getTotals().requestCount, 0, 'cache hit not counted');

    const miss = await wrappedFetch(`${ORIGIN}/missing.js`);
    assert.equal(miss.headers.get(FROM_CACHE_HEADER), null, 'network answer is not marked');
    await flush();
    const totals = getTotals();
    assert.equal(totals.requestCount, 1, 'cache miss counted');
    assert.equal(totals.totalBytes, 12);
  });

  it('AC-52: the caller gets the same response object, body and headers unchanged', async () => {
    const response = cachedResponse(2);
    _stub = () => response;
    const got = await wrappedFetch(WASM);
    assert.equal(got, response);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('content-length'), '2');
    assert.equal(await got.text(), 'c', 'body not consumed by the counter');

    const fresh = networkResponse(1);
    _stub = () => fresh;
    assert.equal(await wrappedFetch(MODEL), fresh);
    await flush();
    assert.equal(await fresh.text(), 'n', 'network body not consumed either');
  });

  it('only the value "1" counts as a mark', async () => {
    _stub = () =>
      new Response('x', { headers: { [FROM_CACHE_HEADER]: '0', 'content-length': '1' } });
    await wrappedFetch(MODEL);
    await flush();
    assert.equal(getTotals().requestCount, 1);
  });
});

// ─── Property ───────────────────────────────────────────────────────────────

describe('kit/net — property P-15', () => {
  it('P-15: for any mix of cache hits and network answers, requestCount equals the number of network answers (and totalBytes their sum)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ fromCache: fc.boolean(), bytes: fc.nat(100000) }), { maxLength: 30 }),
        async (mix) => {
          reset();
          let i = 0;
          _stub = () => {
            const { fromCache, bytes } = mix[i++];
            return fromCache ? cachedResponse(bytes) : networkResponse(bytes);
          };
          for (let n = 0; n < mix.length; n += 1) await wrappedFetch(MODEL);
          await flush();

          const network = mix.filter((m) => !m.fromCache);
          const totals = getTotals();
          assert.equal(totals.requestCount, network.length);
          assert.equal(
            totals.totalBytes,
            network.reduce((sum, m) => sum + m.bytes, 0),
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});
