/**
 * tests/basic.test.js
 *
 * Tests for kit/see/basic.js — basic-mode object detector.
 *
 * Acceptance criteria covered:
 *   AC-6:  A result event is emitted for each processed frame and contains
 *          at least label, score, box, and mode.
 *   AC-10: score is in the range [0, 1].
 *
 * Property tests (design.md §6):
 *   P-11: a Detection with score outside [0, 1] is clamped before emission.
 *
 * Additional cases:
 *   - Threshold filtering: detections below the threshold are excluded.
 *   - Progress events: kit:progress is emitted during init() with the correct
 *     block name and phase values.
 *   - Loader error: a rejected loadModel promise surfaces as a rejected
 *     init() promise with a clear message.
 *
 * Uses node:test, node:assert, and fast-check.
 * Runs under Node 22 without a browser — no DOM globals needed.
 * globalThis.dispatchEvent / CustomEvent are stubbed where needed.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { init, run, isReady, _reset } from '../kit/see/basic.js';

// ─── Stub helpers ─────────────────────────────────────────────────────────────

/** Save and restore a set of globalThis keys around a test. */
function saveGlobals(...keys) {
  const saved = Object.fromEntries(
    keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]),
  );
  return () => {
    for (const [k, desc] of Object.entries(saved)) {
      if (desc === undefined) {
        delete globalThis[k];
      } else {
        Object.defineProperty(globalThis, k, desc);
      }
    }
  };
}

/**
 * Install minimal CustomEvent + dispatchEvent stubs on globalThis.
 * Returns { events, restore }.
 *   events — array of CustomEvent objects dispatched while the stubs are live.
 *   restore — call in afterEach to put globalThis back.
 */
function stubEvents() {
  const events = [];
  const restore = saveGlobals('CustomEvent', 'dispatchEvent');

  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail ?? null;
    }
  };
  globalThis.dispatchEvent = (ev) => {
    events.push(ev);
  };

  return { events, restore };
}

/**
 * Build a minimal loadModel stub that returns a model handle whose detect()
 * method resolves to `rawBoxes`.
 *
 * @param {object[]} rawBoxes
 * @param {{ onProgressCalls?: object[] }} [opts]
 * @returns {Function} loadModel
 */
function makeLoader(rawBoxes, opts = {}) {
  return async (_url, { onProgress } = {}) => {
    // Simulate a progress callback during download.
    if (typeof onProgress === 'function') {
      onProgress({ phase: 'download', loaded: 1024, total: 4096 });
      onProgress({ phase: 'download', loaded: 4096, total: 4096 });
    }
    return {
      async detect(_imageLike) {
        return rawBoxes;
      },
    };
  };
}

/** Minimal valid config for tests that do not need customisation. */
function baseConfig(rawBoxes, extraConfig = {}) {
  return {
    modelUrl: 'https://example.com/model.onnx',
    wasmPaths: 'https://example.com/wasm/',
    loadModel: makeLoader(rawBoxes),
    ...extraConfig,
  };
}

// ─── beforeEach / afterEach: always reset module state ────────────────────────

beforeEach(() => _reset());
afterEach(() => _reset());

// ─── 1. Result shape (AC-6) ───────────────────────────────────────────────────

describe('run() — result shape (AC-6)', () => {
  it('each Detection has label (string), score (number), box ({x,y,w,h}), and mode "basic"', async () => {
    const raw = [
      { label: 'cup', score: 0.9, box: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } },
      { label: 'book', score: 0.7, box: { x: 0.5, y: 0.1, w: 0.2, h: 0.3 } },
    ];
    await init(baseConfig(raw));
    const result = await run({});

    assert.equal(result.length, 2);
    for (const det of result) {
      assert.equal(typeof det.label, 'string', 'label must be a string');
      assert.equal(typeof det.score, 'number', 'score must be a number');
      assert.ok(det.box !== null && typeof det.box === 'object', 'box must be an object');
      assert.equal(typeof det.box.x, 'number', 'box.x must be a number');
      assert.equal(typeof det.box.y, 'number', 'box.y must be a number');
      assert.equal(typeof det.box.w, 'number', 'box.w must be a number');
      assert.equal(typeof det.box.h, 'number', 'box.h must be a number');
      assert.equal(det.mode, 'basic', 'mode must be "basic"');
    }
  });

  it('label matches the raw label string', async () => {
    const raw = [{ label: 'bicycle', score: 0.8, box: { x: 0, y: 0, w: 0.5, h: 0.5 } }];
    await init(baseConfig(raw));
    const [det] = await run({});
    assert.equal(det.label, 'bicycle');
  });

  it('box values are preserved from the raw output', async () => {
    const raw = [{ label: 'chair', score: 0.95, box: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } }];
    await init(baseConfig(raw));
    const [det] = await run({});
    assert.equal(det.box.x, 0.1);
    assert.equal(det.box.y, 0.2);
    assert.equal(det.box.w, 0.3);
    assert.equal(det.box.h, 0.4);
  });

  it('returns an empty array when the raw model returns no boxes', async () => {
    await init(baseConfig([]));
    const result = await run({});
    assert.deepEqual(result, []);
  });
});

// ─── 2. Score range (AC-10, P-11) ────────────────────────────────────────────

describe('run() — score clamping (AC-10, P-11)', () => {
  it('score from raw 0.75 is preserved exactly', async () => {
    const raw = [{ label: 'dog', score: 0.75, box: { x: 0, y: 0, w: 1, h: 1 } }];
    await init(baseConfig(raw));
    const [det] = await run({});
    assert.equal(det.score, 0.75);
  });

  it('score from raw 1.0 is not exceeded', async () => {
    const raw = [{ label: 'cat', score: 1.0, box: { x: 0, y: 0, w: 1, h: 1 } }];
    await init(baseConfig(raw));
    const [det] = await run({});
    assert.ok(det.score <= 1, `score ${det.score} must be ≤ 1`);
  });

  it('raw score > 1 is clamped to 1', async () => {
    const raw = [{ label: 'car', score: 1.5, box: { x: 0, y: 0, w: 1, h: 1 } }];
    // threshold 0 so it isn't filtered
    await init(baseConfig(raw, { threshold: 0 }));
    const [det] = await run({});
    assert.equal(det.score, 1);
  });

  it('raw score < 0 is clamped to 0 (not emitted when threshold > 0)', async () => {
    // With threshold=0, it should still appear but clamped to 0.
    const raw = [{ label: 'bird', score: -0.3, box: { x: 0, y: 0, w: 1, h: 1 } }];
    await init(baseConfig(raw, { threshold: 0 }));
    const [det] = await run({});
    assert.equal(det.score, 0, 'negative score must be clamped to 0');
  });

  it('raw score 2.0 is clamped to 1 (way out of range)', async () => {
    const raw = [{ label: 'table', score: 2.0, box: { x: 0, y: 0, w: 1, h: 1 } }];
    await init(baseConfig(raw, { threshold: 0 }));
    const [det] = await run({});
    assert.equal(det.score, 1);
  });

  it('P-11: for any raw score in [-1, 2], emitted score is always in [0, 1]', async () => {
    // We need to reinit per run, so we build a mutable rawBoxes array.
    await fc.assert(
      fc.asyncProperty(
        fc.float({ min: -1, max: 2, noNaN: true }),
        async (rawScore) => {
          _reset();
          const raw = [{ label: 'object', score: rawScore, box: { x: 0, y: 0, w: 0.5, h: 0.5 } }];
          await init(baseConfig(raw, { threshold: 0 }));
          const dets = await run({});
          // With threshold=0, every raw box produces a detection.
          assert.equal(dets.length, 1, `expected 1 detection for rawScore ${rawScore}`);
          const score = dets[0].score;
          assert.ok(
            score >= 0 && score <= 1,
            `score ${score} out of [0, 1] for rawScore ${rawScore}`,
          );
        },
      ),
      { numRuns: 200 },
    );
  });
});

// ─── 3. Threshold filtering ───────────────────────────────────────────────────

describe('run() — threshold filtering', () => {
  it('default threshold 0.5 excludes detections with score < 0.5', async () => {
    const raw = [
      { label: 'low',  score: 0.3,  box: { x: 0, y: 0, w: 0.5, h: 0.5 } },
      { label: 'high', score: 0.8,  box: { x: 0.5, y: 0, w: 0.5, h: 0.5 } },
    ];
    await init(baseConfig(raw));
    const result = await run({});
    assert.equal(result.length, 1);
    assert.equal(result[0].label, 'high');
  });

  it('a detection with score exactly equal to threshold is excluded (strict less-than)', async () => {
    // threshold default = 0.5; score 0.5 → 0.5 < 0.5 is false → included.
    // But score 0.4999 < 0.5 → excluded.
    const raw = [
      { label: 'borderline', score: 0.4999, box: { x: 0, y: 0, w: 1, h: 1 } },
    ];
    await init(baseConfig(raw));
    const result = await run({});
    assert.equal(result.length, 0, 'score just below threshold must be excluded');
  });

  it('a detection with score equal to threshold is included', async () => {
    const raw = [
      { label: 'exact', score: 0.5, box: { x: 0, y: 0, w: 1, h: 1 } },
    ];
    await init(baseConfig(raw));
    const result = await run({});
    assert.equal(result.length, 1, 'score equal to threshold must be included');
  });

  it('custom threshold filters correctly', async () => {
    const raw = [
      { label: 'low',  score: 0.55, box: { x: 0, y: 0, w: 0.5, h: 0.5 } },
      { label: 'high', score: 0.85, box: { x: 0.5, y: 0, w: 0.5, h: 0.5 } },
    ];
    await init(baseConfig(raw, { threshold: 0.7 }));
    const result = await run({});
    assert.equal(result.length, 1);
    assert.equal(result[0].label, 'high');
  });

  it('threshold 0 passes all detections (even score 0 after clamping)', async () => {
    const raw = [
      { label: 'a', score: -1, box: { x: 0, y: 0, w: 0.5, h: 0.5 } },
      { label: 'b', score:  0, box: { x: 0.5, y: 0, w: 0.5, h: 0.5 } },
      { label: 'c', score:  0.1, box: { x: 0, y: 0, w: 1, h: 1 } },
    ];
    await init(baseConfig(raw, { threshold: 0 }));
    const result = await run({});
    assert.equal(result.length, 3, 'threshold 0 must pass all boxes');
  });

  it('threshold 1 passes only score >= 1 (clamped)', async () => {
    const raw = [
      { label: 'almost', score: 0.999, box: { x: 0, y: 0, w: 0.5, h: 0.5 } },
      { label: 'max',    score: 1.0,   box: { x: 0.5, y: 0, w: 0.5, h: 0.5 } },
      { label: 'over',   score: 2.0,   box: { x: 0, y: 0, w: 1, h: 1 } },
    ];
    await init(baseConfig(raw, { threshold: 1 }));
    const result = await run({});
    // 'almost' (0.999 < 1) excluded; 'max' (1.0 >= 1) and 'over' (clamped to 1 >= 1) included.
    assert.equal(result.length, 2);
    const labels = result.map((d) => d.label).sort();
    assert.deepEqual(labels, ['max', 'over']);
  });
});

// ─── 4. Progress events ───────────────────────────────────────────────────────

describe('init() — progress events', () => {
  it('emits at least one kit:progress event during init()', async () => {
    const { events, restore } = stubEvents();
    try {
      await init(baseConfig([]));
      const progressEvents = events.filter((e) => e.type === 'kit:progress');
      assert.ok(
        progressEvents.length >= 1,
        `expected ≥1 kit:progress events, got ${progressEvents.length}`,
      );
    } finally {
      restore();
    }
  });

  it('every kit:progress event has block === "see:basic"', async () => {
    const { events, restore } = stubEvents();
    try {
      await init(baseConfig([]));
      const progressEvents = events.filter((e) => e.type === 'kit:progress');
      for (const ev of progressEvents) {
        assert.equal(ev.detail.block, 'see:basic');
      }
    } finally {
      restore();
    }
  });

  it('progress events include a "download" phase event from the loader callback', async () => {
    const { events, restore } = stubEvents();
    try {
      await init(baseConfig([]));
      const phases = events
        .filter((e) => e.type === 'kit:progress')
        .map((e) => e.detail.phase);
      assert.ok(
        phases.includes('download'),
        `expected "download" phase among: ${JSON.stringify(phases)}`,
      );
    } finally {
      restore();
    }
  });

  it('progress events include a "model-init" phase event after load completes', async () => {
    const { events, restore } = stubEvents();
    try {
      await init(baseConfig([]));
      const phases = events
        .filter((e) => e.type === 'kit:progress')
        .map((e) => e.detail.phase);
      assert.ok(
        phases.includes('model-init'),
        `expected "model-init" phase among: ${JSON.stringify(phases)}`,
      );
    } finally {
      restore();
    }
  });

  it('each kit:progress detail has {block, phase, loaded, total}', async () => {
    const { events, restore } = stubEvents();
    try {
      await init(baseConfig([]));
      const progressEvents = events.filter((e) => e.type === 'kit:progress');
      for (const ev of progressEvents) {
        const { block, phase, loaded, total } = ev.detail;
        assert.equal(typeof block,  'string', 'block must be a string');
        assert.equal(typeof phase,  'string', 'phase must be a string');
        assert.equal(typeof loaded, 'number', 'loaded must be a number');
        assert.equal(typeof total,  'number', 'total must be a number');
      }
    } finally {
      restore();
    }
  });

  it('no kit:progress is dispatched when globalThis.dispatchEvent is absent', async () => {
    // Should not throw even without dispatchEvent.
    const restore = saveGlobals('dispatchEvent', 'CustomEvent');
    try {
      delete globalThis.dispatchEvent;
      delete globalThis.CustomEvent;
      // init must complete without error.
      await assert.doesNotReject(() => init(baseConfig([])));
    } finally {
      restore();
    }
  });
});

// ─── 5. Loader error propagation ─────────────────────────────────────────────

describe('init() — loader errors surface as rejected promises', () => {
  it('rejects when loadModel throws a plain Error', async () => {
    const failingLoader = async () => {
      throw new Error('disk full');
    };
    await assert.rejects(
      () => init({ ...baseConfig([]), loadModel: failingLoader }),
      (err) => {
        assert.ok(err instanceof Error, 'must be an Error instance');
        assert.ok(
          err.message.includes('disk full'),
          `error message should contain original message; got: "${err.message}"`,
        );
        return true;
      },
    );
  });

  it('rejects when loadModel rejects with a string reason', async () => {
    const failingLoader = async () => {
      // eslint-disable-next-line no-throw-literal
      throw 'network error';
    };
    await assert.rejects(
      () => init({ ...baseConfig([]), loadModel: failingLoader }),
      (err) => {
        assert.ok(err instanceof Error, 'must be an Error instance');
        assert.ok(
          err.message.includes('network error'),
          `error message should contain string reason; got: "${err.message}"`,
        );
        return true;
      },
    );
  });

  it('rejects when loadModel returns an object without a detect() method', async () => {
    const badLoader = async () => ({ notDetect: () => {} });
    await assert.rejects(
      () => init({ ...baseConfig([]), loadModel: badLoader }),
      (err) => {
        assert.ok(err instanceof TypeError, 'must be a TypeError');
        assert.ok(
          err.message.includes('detect'),
          `error message should mention "detect"; got: "${err.message}"`,
        );
        return true;
      },
    );
  });

  it('rejects when loadModel returns null', async () => {
    const nullLoader = async () => null;
    await assert.rejects(
      () => init({ ...baseConfig([]), loadModel: nullLoader }),
    );
  });

  it('error message starts with "basic.js:" for easy identification', async () => {
    const failingLoader = async () => {
      throw new Error('some failure');
    };
    await assert.rejects(
      () => init({ ...baseConfig([]), loadModel: failingLoader }),
      (err) => {
        assert.ok(
          err.message.startsWith('basic.js:'),
          `expected message to start with "basic.js:"; got: "${err.message}"`,
        );
        return true;
      },
    );
  });
});

// ─── 6. Guard: run() before init() ───────────────────────────────────────────

describe('run() — guard before init()', () => {
  it('rejects when run() is called before init()', async () => {
    await assert.rejects(
      () => run({}),
      (err) => {
        assert.ok(err instanceof Error);
        assert.ok(err.message.includes('init'), `expected "init" in message: "${err.message}"`);
        return true;
      },
    );
  });
});

// ─── 7. isReady() ────────────────────────────────────────────────────────────

describe('isReady()', () => {
  it('is false before init()', () => {
    assert.equal(isReady(), false);
  });

  it('is true after a successful init()', async () => {
    await init(baseConfig([]));
    assert.equal(isReady(), true);
  });

  it('is false after a failed init()', async () => {
    const failingLoader = async () => { throw new Error('oops'); };
    await assert.rejects(() => init({ ...baseConfig([]), loadModel: failingLoader }));
    assert.equal(isReady(), false);
  });
});
