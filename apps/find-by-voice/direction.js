/**
 * apps/find-by-voice/direction.js
 *
 * Direction message builder (design §3.2). Pure, synchronous, no imports.
 *
 * Receives the SPOKEN name (main.js maps the raw label through
 * kit/see/spoken-names.js first). The side comes from kit/see/side.js.
 *
 * The direction depends only on where the box lies in the picture. The
 * optional size cue uses only the fraction of the picture the box covers.
 * Neither is a distance measurement; no metres, no navigation guidance.
 */

/** Box area fraction at or above which the cue is "close". */
export const CLOSE_AREA = 0.25;

/** Box area fraction below which the cue is "far". */
export const FAR_AREA = 0.05;

/** UI note shown whenever a size cue is present. */
export const SIZE_CUE_NOTE =
  "'Close' means the object is large in the picture, not that a distance has been measured.";

const PHRASES = Object.freeze({
  left: 'to your left',
  center: 'in front of you',
  right: 'to your right',
});

/**
 * @typedef {Object} DirectionMessage
 * @property {string} text     - e.g. 'Potted plant, to your left.'
 * @property {'close'|'far'} [sizeCue] - only when a box was given and its
 *                                 area is large or small
 * @property {string} [note]   - SIZE_CUE_NOTE, present with sizeCue
 */

/**
 * Fraction of the picture covered by the box, or null when unusable.
 * @param {{w:number,h:number}|null|undefined} box
 * @returns {number|null}
 */
function areaFraction(box) {
  if (!box || typeof box !== 'object') return null;
  const { w, h } = box;
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  return clamp(w) * clamp(h);
}

/**
 * Build the direction message for a found object.
 *
 * @param {string} targetSpokenName - from the spoken-names table
 * @param {'left'|'center'|'right'} side
 * @param {{x:number,y:number,w:number,h:number}|null} [box] - frame fractions
 * @returns {DirectionMessage}
 */
export function buildDirectionMessage(targetSpokenName, side, box) {
  if (typeof targetSpokenName !== 'string' || targetSpokenName.trim() === '') {
    throw new TypeError('targetSpokenName must be a non-empty string');
  }
  if (!Object.hasOwn(PHRASES, side)) {
    throw new TypeError(`unknown side: ${String(side)}`);
  }

  const name = targetSpokenName.trim();
  const label = name.charAt(0).toUpperCase() + name.slice(1);

  const area = areaFraction(box);
  let sizeCue;
  if (area !== null) {
    if (area >= CLOSE_AREA) sizeCue = 'close';
    else if (area < FAR_AREA) sizeCue = 'far';
  }

  if (sizeCue === undefined) {
    return { text: `${label}, ${PHRASES[side]}.` };
  }
  return {
    text: `${label}, ${PHRASES[side]}, ${sizeCue}.`,
    sizeCue,
    note: SIZE_CUE_NOTE,
  };
}
