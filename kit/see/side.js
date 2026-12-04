/**
 * kit/see/side.js
 *
 * Map a normalised box-centre-x to a side string.
 *
 * REQ-6: box-centre-x < 1/3 → 'left'; 1/3–2/3 → 'center'; > 2/3 → 'right'.
 *        The centre is the middle third. It was 0.4–0.6 until 4 Dec 2026: an
 *        object held in the middle was easily announced as left or right.
 * REQ-7: when facingMode is 'user' (front camera), swap 'left' and 'right'
 *        so directions are from the user's point of view.
 *
 * Pure, synchronous, no imports, no browser globals.
 */

/** Lower boundary of the centre band. */
const CENTER_MIN = 1 / 3;

/** Upper boundary of the centre band. */
const CENTER_MAX = 2 / 3;

/**
 * Map a normalised box-centre-x to a side string.
 *
 * @param {number} cx            - box centre x as fraction of frame width [0, 1]
 * @param {boolean} isFrontCamera - true when the camera points at the user
 *                                  (kit/see/facing.js)
 * @returns {'left'|'center'|'right'} side from the user's point of view
 */
export function toSide(cx, isFrontCamera) {
  let side;
  if (cx < CENTER_MIN) {
    side = 'left';
  } else if (cx > CENTER_MAX) {
    side = 'right';
  } else {
    side = 'center';
  }

  if (isFrontCamera) {
    if (side === 'left') return 'right';
    if (side === 'right') return 'left';
  }

  return side;
}
