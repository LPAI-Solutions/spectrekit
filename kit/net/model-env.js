/**
 * kit/net/model-env.js
 *
 * Configures the transformers.js env object for online or offline use.
 *
 * Problem (measurement M5): when offline, setting
 *   env.allowRemoteModels = false; env.allowLocalModels = false
 * throws inside transformers.js. The correct offline pair is
 *   env.allowRemoteModels = false; env.allowLocalModels = true
 * but that makes transformers.js probe for optional sidecar files
 * (e.g. tokenizer_config.json) under env.localModelPath from the
 * page's own origin. Those files do not exist for D-FINE, so each
 * probe is a 404 — counted as a network request even though no
 * useful data is transferred.
 *
 * Fix: set env.localModelPath to LOCAL_MODEL_PREFIX and wrap env.fetch
 * so any request whose path starts with that prefix returns a synthetic
 * 404 without hitting the network at all. The network counter therefore
 * stays at zero after model caching.
 *
 * Usage:
 *   import { env } from '@huggingface/transformers';
 *   import { configureModelEnv } from 'kit/net/model-env.js';
 *
 *   // At app start (before any pipeline call):
 *   configureModelEnv(env, { offline: !navigator.onLine });
 *
 *   // When network state changes:
 *   configureModelEnv(env, { offline: true }); // idempotent; re-applies safely
 *
 * No imports from outside kit/. Does not import transformers.js itself;
 * the caller passes the env object in so this module stays testable
 * without loading any ML runtime.
 *
 * REQ-35, REQ-36, REQ-37 / design §3.9
 */

/**
 * Sentinel prefix used as env.localModelPath when offline.
 *
 * transformers.js prepends this to every model ID when constructing
 * a local path, producing URLs like:
 *   /__spectrekit_no_local_models__/onnx-community/dfine_s_coco-ONNX/...
 *
 * The wrapped fetch recognises this prefix and returns a synthetic 404
 * before any network I/O occurs.
 *
 * @type {string}
 */
export const LOCAL_MODEL_PREFIX = '/__spectrekit_no_local_models__/';

/**
 * Tag attached to a wrapper function so we can detect double-wrapping.
 * Value is arbitrary; presence is what matters.
 */
const WRAPPER_TAG = '__spectrekit_model_env_wrapper__';

/**
 * Configure the transformers.js env object for online or offline use.
 *
 * Online  (offline=false):
 *   env.allowRemoteModels = true
 *   env.allowLocalModels  = false
 *
 * Offline (offline=true):
 *   env.allowRemoteModels = false
 *   env.allowLocalModels  = true
 *   env.localModelPath    = LOCAL_MODEL_PREFIX
 *   env.fetch             = wrapper that answers any URL whose path starts
 *                           with LOCAL_MODEL_PREFIX with a synthetic
 *                           Response(null, {status:404}) without calling
 *                           baseFetch, and passes all other URLs to
 *                           baseFetch unchanged.
 *
 * Idempotent: calling configureModelEnv twice with the same offline value
 * applies the same settings without wrapping the wrapper again.
 *
 * env.useBrowserCache is never touched.
 *
 * @param {object} env - the transformers.js env object (env from
 *   '@huggingface/transformers'). Must be a non-null object.
 * @param {object} [options]
 * @param {boolean} [options.offline=false] - true when no network is expected.
 * @param {Function} [options.baseFetch] - the fetch function that non-prefix
 *   URLs are delegated to. Defaults to env.fetch ?? globalThis.fetch.
 *   Captured once at call time; subsequent calls with the same offline value
 *   do not change the already-installed base.
 * @returns {object} env (returned for chaining)
 */
export function configureModelEnv(
  env,
  { offline = false, baseFetch = env.fetch ?? globalThis.fetch } = {},
) {
  if (env == null || typeof env !== 'object') {
    throw new TypeError('configureModelEnv: env must be a non-null object');
  }

  if (!offline) {
    // ── Online ────────────────────────────────────────────────────────────
    env.allowRemoteModels = true;
    env.allowLocalModels = false;
    // No fetch wrapper needed; remove one if it was installed previously.
    if (env.fetch && env.fetch[WRAPPER_TAG]) {
      env.fetch = env.fetch[WRAPPER_TAG + '_base'] ?? baseFetch;
    }
    return env;
  }

  // ── Offline ──────────────────────────────────────────────────────────────
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = LOCAL_MODEL_PREFIX;

  // If the current env.fetch is already our wrapper, do not wrap again.
  if (env.fetch && env.fetch[WRAPPER_TAG]) {
    return env;
  }

  // Resolve the base: if env.fetch was set before this call and is not our
  // wrapper, use it; otherwise use the baseFetch option (which defaults to
  // globalThis.fetch at call time).
  const resolvedBase =
    env.fetch && !env.fetch[WRAPPER_TAG] ? env.fetch : baseFetch;

  /**
   * Fetch wrapper.
   *
   * Requests whose URL path starts with LOCAL_MODEL_PREFIX are answered
   * with a synthetic 404 Response without touching the network.
   * All other requests are forwarded to resolvedBase unchanged.
   *
   * @param {string|URL|Request} input
   * @param {RequestInit} [init]
   * @returns {Promise<Response>}
   */
  async function wrappedFetch(input, init) {
    // Normalise to a string URL for path inspection.
    const urlStr =
      input instanceof Request
        ? input.url
        : input instanceof URL
        ? input.href
        : String(input);

    let path;
    try {
      // Absolute URL — extract pathname.
      path = new URL(urlStr).pathname;
    } catch {
      // Not an absolute URL. Either a relative path (the string itself is
      // the path-like portion) or an unparseable absolute URL that still
      // contains the prefix — extract from the prefix onward in that case.
      const idx = urlStr.indexOf(LOCAL_MODEL_PREFIX);
      path = idx >= 0 ? urlStr.slice(idx) : urlStr;
    }

    if (path.startsWith(LOCAL_MODEL_PREFIX)) {
      // Return a synthetic 404 without any network I/O.
      return new Response(null, { status: 404 });
    }

    return resolvedBase(input, init);
  }

  // Tag the wrapper so idempotence checks can identify it.
  wrappedFetch[WRAPPER_TAG] = true;
  // Stash the base so the online path can unwrap if needed.
  wrappedFetch[WRAPPER_TAG + '_base'] = resolvedBase;

  env.fetch = wrappedFetch;

  return env;
}
