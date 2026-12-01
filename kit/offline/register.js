/**
 * kit/offline/register.js
 *
 * App-side helper to register the SpectreKit service worker.
 *
 * Usage (from an app, e.g. apps/haunted-mirror/index.html):
 *
 *   import { registerOffline } from '../../kit/offline/register.js';
 *   registerOffline({
 *     swUrl: '../../kit/offline/sw.js',
 *     version: '1',                       // bump to release a new shell
 *     shellUrls: [                         // app shell + self-hosted WASM
 *       new URL('../../index.html', import.meta.url).href,
 *       // ... vendor/orft wasm files
 *     ],
 *   });
 *
 * The worker reads its shell list from `shell-manifest.json` next to sw.js;
 * the app must provide that file (see the header comment in sw.js).
 *
 * No-op when serviceWorker is unsupported or registration fails: the app
 * then works online-only until a browser with service workers is used.
 */

/**
 * How long the page may stay idle before the worker is registered anyway
 * (F12: the worker downloads about 42 MB, which must not compete with the
 * first model load and the first frame).
 */
export const IDLE_REGISTER_MS = 30000;

/**
 * Delay a registration until the first successful result, or until the page
 * has been idle for `idleMs`. The registration runs at most once and never
 * throws; a failing `register` is logged and ignored.
 *
 * Calls (all safe to repeat, none throws):
 *   arm()     start the idle timer (after the page has started)
 *   hold()    a cycle is running: stop the idle timer, so the download does
 *             not start in the middle of a first model load
 *   release() a cycle ended without a result: start the idle timer again
 *   trigger() the first successful result: register now
 *
 * @param {{ register: Function, idleMs?: number,
 *           setTimeout?: Function, clearTimeout?: Function }} options
 * @returns {{ arm: Function, hold: Function, release: Function,
 *             trigger: Function, started: () => boolean }}
 */
export function createDeferredRegistration({
  register,
  idleMs = IDLE_REGISTER_MS,
  setTimeout: setTimer = (...args) => globalThis.setTimeout(...args),
  clearTimeout: clearTimer = (...args) => globalThis.clearTimeout(...args),
} = {}) {
  let timer = null;
  let started = false;

  const stopTimer = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  const trigger = () => {
    if (started) return;
    started = true;
    stopTimer();
    try {
      Promise.resolve(register?.()).catch((err) => {
        console.warn('[kit/offline] deferred registration failed:', err);
      });
    } catch (err) {
      console.warn('[kit/offline] deferred registration failed:', err);
    }
  };

  const arm = () => {
    if (started) return;
    stopTimer();
    timer = setTimer(() => {
      timer = null;
      trigger();
    }, idleMs);
    timer?.unref?.(); // a pending idle timer must not keep Node alive
  };

  return { arm, hold: stopTimer, release: arm, trigger, started: () => started };
}

/**
 * Register the offline worker.
 *
 * @param {{ swUrl: string, version: string, navigatorImpl?: Object }} options
 *   swUrl           - URL of kit/offline/sw.js, relative or absolute
 *   version         - shell version; appended as ?v= so a new version
 *                     triggers the browser's SW update flow
 *   navigatorImpl  - injectable for tests (defaults to globalThis.navigator)
 * @returns {Promise<ServiceWorkerRegistration|null>} null when unsupported/failed
 */
export async function registerOffline({ swUrl, version, navigatorImpl }) {
  const nav = navigatorImpl ?? globalThis.navigator;

  if (!nav || typeof nav !== 'object' || !('serviceWorker' in nav)) {
    return null;
  }

  const url = `${swUrl}?v=${encodeURIComponent(version)}`;

  try {
    // sw.js uses ES module imports; it must be registered as a module worker.
    return await nav.serviceWorker.register(url, { type: 'module' });
  } catch (err) {
    console.warn('[kit/offline] service worker registration failed:', err);
    return null;
  }
}

/** The app's own worker, relative to the page (every app has a sw.js). */
export const OFFLINE_SW_URL = './sw.js';

/**
 * registerOffline for an app: never throws and never rejects. Where
 * serviceWorker is missing registerOffline returns null, and any other
 * failure is logged and ignored, so the app starts the same way.
 *
 * Each app passes its own `version` (the same value as "version" in its
 * shell-manifest.json; tests keep them equal).
 *
 * @param {{ version: string, swUrl?: string, register?: Function,
 *           navigatorImpl?: object }} options  register, navigatorImpl: test hooks
 * @returns {Promise<object|null>}
 */
export async function registerOfflineSafely({
  version,
  swUrl = OFFLINE_SW_URL,
  register = registerOffline,
  navigatorImpl,
} = {}) {
  try {
    return (await register({ swUrl, version, navigatorImpl })) ?? null;
  } catch (err) {
    console.warn('[kit/offline] offline worker not registered:', err);
    return null;
  }
}

