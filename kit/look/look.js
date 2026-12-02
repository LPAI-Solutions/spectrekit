/**
 * kit/look/look.js — the stored look of the landing page, for the apps.
 *
 * The landing page (index.html) lets a visitor choose look "a" (Trick, spooky,
 * default) or look "b" (Treat, friendly) and stores the choice in the browser
 * under LOOK_KEY. The apps read that choice once at load and set it on <body>
 * as data-look="a" or data-look="b"; their styles.css does the rest.
 *
 * Read only. This module never writes the key and shows no switch. It makes no
 * request and has no import, timer or listener.
 *
 * Rule (same as the inline script of index.html, a test keeps them equal):
 * the look is "b" only when the stored value is exactly the string "b".
 * Nothing stored, any other value, a missing or blocked storage and a storage
 * that throws all give "a".
 *
 * → REQ-LP-20, REQ-HM-49, REQ-FV-70
 */

export const LOOK_KEY = 'spectrekit-look';
export const DEFAULT_LOOK = 'a';

/**
 * The look for a storage object. Pure: only reads, never throws.
 *
 * @param {{ getItem(key: string): string|null }|null|undefined} storage
 * @returns {'a'|'b'}
 */
export function lookFromStorage(storage) {
  try {
    return storage.getItem(LOOK_KEY) === 'b' ? 'b' : 'a';
  } catch {
    return DEFAULT_LOOK;
  }
}

/**
 * Read the stored look and set it on the body of the page. Call it once per
 * page load. Never throws: if the storage cannot be reached the look is "a",
 * and if there is no page (a test, a worker) only the look is returned.
 *
 * Reading the storage property can itself throw (storage blocked), so it has
 * its own guard.
 *
 * @param {object} [root] the global object; tests pass a fake
 * @returns {'a'|'b'}
 */
export function applyLook(root = globalThis) {
  let look = DEFAULT_LOOK;
  try {
    look = lookFromStorage(root.localStorage);
  } catch {
    look = DEFAULT_LOOK;
  }
  try {
    root.document.body.setAttribute('data-look', look);
  } catch {
    /* no page to style: the look is still returned */
  }
  return look;
}
