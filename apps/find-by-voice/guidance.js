/**
 * apps/find-by-voice/guidance.js — guiding sound parameters (task 8, design §7).
 *
 * Pure, synchronous, no imports, no browser globals. The Web Audio part is
 * in guidance-player.js.
 *
 * paramsFor(box, facingMode) maps the box of the target in the picture to
 *   pan             stereo position in [-1, 1]; the sign matches the side
 *                   announced by kit/see/side.js (mirrored for the front
 *                   camera, exactly as toSide() does)
 *   beatIntervalMs  clamped to [150, 1000]; shorter when the box centre is
 *                   nearer the picture centre and when the box covers more
 *                   of the picture
 *   centred         box centre within 0.2 of the picture centre (scaled to
 *                   [0, 1]; that is ±10 % of the picture width) and box area
 *                   fraction >= 0.06
 *
 * "Centred" is narrower than the spoken "in front of you" (the middle third,
 * kit/see/side.js) on purpose: the sound leads to the exact middle. It lies
 * completely inside the middle third, so the final tone never comes while the
 * side is left or right.
 *
 * Why these numbers (team calculation, 2 Dec 2026): a cup (about 100 cm²)
 * covers about 0.08 of a laptop camera's picture at 40 cm and 0.04 at 60 cm,
 * so the first limits (0.1 and 0.25, which needs about 23 cm) were never
 * reached, while 0.06 is reached at about 47 cm.
 *
 * "Larger in the picture" is not a distance measurement.
 *
 * → P-FV-7, P-FV-8, P-FV-9, P-FV-10, REQ-FV-63
 */

const MIN_BEAT_MS = 150;
const MAX_BEAT_MS = 1000;
const CENTRED_DISTANCE = 0.2;
const CENTRED_AREA = 0.06;
/** Box area at which the size part of the beat rate is at its fastest. */
const BEAT_FULL_AREA = 0.25;
/** Weight of the horizontal position against the box size in the beat rate. */
const POSITION_WEIGHT = 0.6;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * @typedef {Object} GuidanceParams
 * @property {number}  pan
 * @property {number}  beatIntervalMs
 * @property {boolean} centred
 */

/**
 * @param {{x:number,y:number,w:number,h:number}|null|undefined} box  frame fractions
 * @param {string|boolean|null} [facingMode]  'user' or true (camera.facesUser()) mirrors
 * @returns {GuidanceParams|null}  null when nothing is in view (or the box is unusable)
 */
export function paramsFor(box, facingMode) {
  if (!box || typeof box !== 'object') return null;
  const { x, y, w, h } = box;
  if (![x, y, w, h].every(Number.isFinite)) return null;

  const front = facingMode === 'user' || facingMode === true;
  const cx = clamp(x + w / 2, 0, 1);
  const area = clamp(w, 0, 1) * clamp(h, 0, 1);

  const rawPan = clamp((cx - 0.5) * 2, -1, 1);
  const pan = (front ? -rawPan : rawPan) + 0; // + 0 turns -0 into 0

  const distanceFromCentre = Math.abs(cx - 0.5) * 2;
  const sizeFactor = Math.min(1, area / BEAT_FULL_AREA);
  const closeness =
    POSITION_WEIGHT * (1 - distanceFromCentre) + (1 - POSITION_WEIGHT) * sizeFactor;
  const beatIntervalMs = clamp(
    MAX_BEAT_MS - (MAX_BEAT_MS - MIN_BEAT_MS) * closeness,
    MIN_BEAT_MS,
    MAX_BEAT_MS,
  );

  return {
    pan,
    beatIntervalMs,
    centred: distanceFromCentre < CENTRED_DISTANCE && area >= CENTRED_AREA,
  };
}
