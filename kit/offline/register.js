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
