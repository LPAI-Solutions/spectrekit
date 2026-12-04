/**
 * kit/see/facing.js
 *
 * Which way does the camera point? One rule for the spoken side, the guiding
 * sound and both apps (team fix 4 Dec, outside Kiro, with our AI assistant).
 *
 * A camera that points at the user sees the user's left hand on the RIGHT of
 * the picture, so left and right must be swapped. Order of the rule:
 *
 *   1. what the user chose with the "Camera faces me" checkbox;
 *   2. what the camera reports: 'user' swaps, 'environment' does not;
 *   3. nothing reported, phone or tablet: the apps ask for the rear camera
 *      there, so the camera points away from the user: no swap;
 *   4. nothing reported, laptop or desktop: the webcam sits above the screen
 *      and points at the user: swap.
 *
 * Nothing here opens a camera. The choice is kept in sessionStorage only: it
 * survives a reload and is shared by both apps in the same tab; a new tab
 * starts with the rule again.
 */

const STORAGE_KEY = 'cameraFacesMe';

/**
 * True on phones and tablets. An iPad calls itself "Macintosh", but unlike a
 * Mac it has a touch screen.
 * @param {{ userAgent?: string, maxTouchPoints?: number, userAgentData?: { mobile?: boolean } }} [nav]
 * @returns {boolean}
 */
export function isHandheld(nav = globalThis.navigator) {
  if (nav?.userAgentData?.mobile === true) return true;
  const ua = nav?.userAgent ?? '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  return /Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1;
}

/**
 * The rule above.
 * @param {string|null|undefined} reported  facingMode of the live camera track
 * @param {{ choice?: boolean|null, handheld?: boolean }} [opts]
 * @returns {boolean} true: the camera points at the user, swap left and right
 */
export function cameraFacesUser(reported, { choice = null, handheld = isHandheld() } = {}) {
  if (typeof choice === 'boolean') return choice;
  if (reported === 'user') return true;
  if (reported === 'environment') return false;
  return !handheld;
}

function defaultStorage() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null; // storage blocked by the browser
  }
}

/**
 * Wire the "Camera faces me" checkbox (#facing-toggle). `camera` is the app's
 * camera module: setFacesUser(choice) takes the choice, facesUser() gives the
 * direction in use. The checkbox always shows the direction in use: at once,
 * and after sync(), which the app calls when the camera has opened.
 *
 * @param {object} deps
 * @param {Document|null} deps.document
 * @param {{ setFacesUser?: Function, facesUser?: Function }} deps.camera
 * @param {Storage|null} [deps.storage]
 * @returns {{ sync: () => void }}
 */
export function bindFacingToggle({ document, camera, storage = defaultStorage() }) {
  const toggle = document?.getElementById?.('facing-toggle') ?? null;
  if (!toggle || typeof camera?.facesUser !== 'function') return { sync() {} };

  const sync = () => { toggle.checked = camera.facesUser(); };

  let stored = null;
  try { stored = storage?.getItem(STORAGE_KEY) ?? null; } catch { /* blocked */ }
  camera.setFacesUser(stored === 'true' ? true : stored === 'false' ? false : null);
  sync();

  toggle.addEventListener('change', () => {
    const choice = Boolean(toggle.checked);
    camera.setFacesUser(choice);
    try { storage?.setItem(STORAGE_KEY, String(choice)); } catch { /* blocked */ }
  });
  return { sync };
}
