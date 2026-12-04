/**
 * kit/see/side.js
 *
 * Map a normalised box-centre-x to a side string.
 *
 * REQ-6: box-centre-x < 0.4 → 'left'; 0.4–0.6 → 'center'; > 0.6 → 'right'.
 * REQ-7: when facingMode is 'user' (front camera), swap 'left' and 'right'
 *        so directions are from the user's point of view.
 *
 * Pure, synchronous, no imports, no browser globals.
 */

/** Lower boundary of the centre band. */
const CENTER_MIN = 0.4;

/** Upper boundary of the centre band. */
const CENTER_MAX = 0.6;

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
