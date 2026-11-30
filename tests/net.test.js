/**
 * tests/net.test.js
 *
 * Tests for kit/net: fetch wrapper, counter, allow-list.
 *
 * AC-31: getTotals().totalBytes equals sum of all recorded per-request bytes.
 * AC-32: getTotals().requestCount equals number of recorded requests.
 * AC-34: A request to a non-allowed origin increments violations.
 * P-7:   getTotals().totalBytes === sum(records[*].bytes) at all times.
 * P-8:   getTotals().requestCount === records.length.
 *
 * Uses node:test, node:assert, and fast-check (property tests).
 * Non-allowed test URLs live only here, never in kit/.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

// ─── Module import ──────────────────────────────────────────────────────────
// kit/net/index.js uses a module-level _installed flag and a _records array
// that persist for the lifetime of the module. To keep tests isolated we
// reset() before each test and restore globalThis.fetch after each test.

import { install, getTotals, reset } from '../kit/net/index.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Build a minimal stub Response whose Content-Length header reports the given
 * byte count. The body is empty; the counter reads the header, not the body.
 *
 * @param {number} bytes
 * @returns {Response}
 */
function stubResponse(bytes) {
  return new Response(null, {
    status: 200,
    headers: { 'content-length': String(bytes) },
  });
}

/**
 * Install a stub fetch that returns a response with the given Content-Length.
 * Returns a cleanup function that restores the previous fetch.
 *
 * IMPORTANT: kit/net/index.js's install() is idempotent — it only wraps fetch
 * once per process. We therefore manipulate globalThis.fetch directly in
 * tests (after install() has already been called) to control what the wrapper
 * delegates to.
 *
 * The pattern is:
 *   1. Call install() once (idempotent).
 *   2. Capture the wrapped fetch (globalThis.fetch after install).
 *   3. Per test: replace globalThis.fetch with a fresh wrapper that delegates
 *      to our stub instead of the real network.
 *
 * Because install() captures `originalFetch` at call time and we can only
 * install once per module lifetime, we instead provide a fresh stub *before*
 * calling install() on a fresh module state. Since ES modules are cached and
 * reset() only clears records (not the installed flag), we work around this by
 * overwriting globalThis.fetch *before* the first install(), then calling
 * install() so it wraps our stub. After that, per-test we swap the stub out
 * on the already-installed wrapper by re-assigning globalThis.fetch to a new
 * function that calls the per-test stub and delegates record logic via the
 * already-installed wrapper path.
 *
 * Simpler approach actually used below: we directly drive the counter by
 * calling the installed globalThis.fetch (which is the wrapper) with a URL
 * served by a local stub we inject before each test via a secondary wrapper
 * trick. See setupFetch() below.
 */

// We pre-install once so the wrapper is in place. The stub target is replaced
// per test via the _currentStub variable captured in a closure.

/** @type {((url: string, init?: RequestInit) => Promise<Response>) | null} */
let _currentStub = null;

// A sentinel so we know the base fetch hasn't been called.
globalThis.fetch = async function baseFetch(input, init) {
  if (_currentStub) {
    const url = input instanceof Request ? input.url : String(input);
    return _currentStub(url, init);
  }
  throw new Error('No stub registered. Call setupFetch() first.');
};

// Install the wrapper once. It captures the baseFetch above.
install();

// Keep a reference to the installed wrapper so tests can call it directly.
const wrappedFetch = globalThis.fetch;

/**
 * Register a per-test stub and return a restore function.
 *
 * @param {(url: string) => Response} handler
 * @returns {() => void} restore
 */
function setupFetch(handler) {
  _currentStub = handler;
  return () => { _currentStub = null; };
}

// ─── Utility: wait for the microtask queue ──────────────────────────────────
// _measureBytes is async (clones the response). We must flush the microtask
// queue after each fetch call before asserting totals.
function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

// ─── Test helpers ───────────────────────────────────────────────────────────

/** An allowed origin from the static allow-list. */
const ALLOWED_URL = 'https://huggingface.co/model.bin';

/** A non-allowed origin. Lives only in tests/, never in kit/. */
const DISALLOWED_URL = 'https://example-tracker.test/pixel';

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('kit/net — counter correctness', () => {
  beforeEach(() => reset());

  it('AC-32: requestCount equals number of requests made', async () => {
    const restore = setupFetch(() => stubResponse(100));
    try {
      await wrappedFetch(ALLOWED_URL);
      await wrappedFetch(ALLOWED_URL);
      await wrappedFetch(ALLOWED_URL);
      await flushMicrotasks();
      assert.equal(getTotals().requestCount, 3);
    } finally {
      restore();
    }
  });

  it('AC-31: totalBytes equals sum of per-request bytes', async () => {
    const byteSizes = [42, 1024, 512];
    let callIndex = 0;
    const restore = setupFetch(() => stubResponse(byteSizes[callIndex++]));
    try {
      for (let i = 0; i < byteSizes.length; i++) {
        await wrappedFetch(ALLOWED_URL);
      }
      await flushMicrotasks();
      const expected = byteSizes.reduce((a, b) => a + b, 0);
      assert.equal(getTotals().totalBytes, expected);
    } finally {
      restore();
    }
  });

  it('requestCount is 0 before any requests', () => {
    assert.equal(getTotals().requestCount, 0);
  });

  it('totalBytes is 0 before any requests', () => {
    assert.equal(getTotals().totalBytes, 0);
  });

  it('byOrigin tracks bytes per origin', async () => {
    const restore = setupFetch(() => stubResponse(200));
    try {
      await wrappedFetch(ALLOWED_URL);
      await wrappedFetch(ALLOWED_URL);
      await flushMicrotasks();
      assert.equal(getTotals().byOrigin['https://huggingface.co'], 400);
    } finally {
      restore();
    }
  });

  it('reset() clears all counters', async () => {
    const restore = setupFetch(() => stubResponse(999));
    try {
      await wrappedFetch(ALLOWED_URL);
      await flushMicrotasks();
      assert.equal(getTotals().requestCount, 1);
      reset();
      assert.equal(getTotals().requestCount, 0);
      assert.equal(getTotals().totalBytes, 0);
      assert.equal(getTotals().violations, 0);
    } finally {
      restore();
    }
  });
});

describe('kit/net — violations (AC-34)', () => {
  beforeEach(() => reset());

  it('AC-34: request to non-allowed origin increments violations', async () => {
    const restore = setupFetch(() => stubResponse(50));
    try {
      await wrappedFetch(DISALLOWED_URL);
      await flushMicrotasks();
      assert.ok(
        getTotals().violations >= 1,
        `Expected violations >= 1, got ${getTotals().violations}`,
      );
    } finally {
      restore();
    }
  });

  it('allowed origin does not increment violations', async () => {
    const restore = setupFetch(() => stubResponse(50));
    try {
      await wrappedFetch(ALLOWED_URL);
      await flushMicrotasks();
      assert.equal(getTotals().violations, 0);
    } finally {
      restore();
    }
  });

  it('mixed requests: only non-allowed increment violations', async () => {
    let call = 0;
    const restore = setupFetch(() => stubResponse(10));
    try {
      await wrappedFetch(ALLOWED_URL);       // allowed
      await wrappedFetch(DISALLOWED_URL);    // violation
      await wrappedFetch(DISALLOWED_URL);    // violation
      await wrappedFetch(ALLOWED_URL);       // allowed
      await flushMicrotasks();
      assert.equal(getTotals().requestCount, 4);
      assert.equal(getTotals().violations, 2);
    } finally {
      restore();
    }
  });
});

describe('kit/net — property tests', () => {
  beforeEach(() => reset());

  it('P-7: totalBytes always equals sum of simulated bytes', async () => {
    // For each run of the property we reset, inject N requests with known
    // byte sizes, then assert totalBytes === sum.
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.nat({ max: 1_000_000 }), { minLength: 0, maxLength: 20 }),
        async (byteSizes) => {
          reset();
          let idx = 0;
          const restore = setupFetch(() => stubResponse(byteSizes[idx++] ?? 0));
          try {
            for (let i = 0; i < byteSizes.length; i++) {
              await wrappedFetch(ALLOWED_URL);
            }
            await flushMicrotasks();
            const expected = byteSizes.reduce((a, b) => a + b, 0);
            assert.equal(getTotals().totalBytes, expected);
          } finally {
            restore();
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('P-8: requestCount always equals number of requests made', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 20 }),
        async (n) => {
          reset();
          const restore = setupFetch(() => stubResponse(0));
          try {
            for (let i = 0; i < n; i++) {
              await wrappedFetch(ALLOWED_URL);
            }
            await flushMicrotasks();
            assert.equal(getTotals().requestCount, n);
          } finally {
            restore();
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
