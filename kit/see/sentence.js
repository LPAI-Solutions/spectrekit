/**
 * kit/see/sentence.js
 *
 * Build a short English sentence from a detection array.
 *
 * REQ-13: Sort by proximity (largest box.y + box.h first), then by score
 *         descending as a tie-breaker. Take at most 2 objects.
 * REQ-14: One object  → 'A <label>. To your <side>.'
 *         Two objects → 'A <label> to your <side> and a <label> to your <side>.'
 * REQ-15: Empty array → ''.
 *
 * Pure, synchronous, deterministic. No I/O, no browser globals, no imports.
 */

/**
 * Build a short English sentence from a detection array.
 *
 * @param {Detection[]} detections
 * @returns {string}
 */
export function buildSentence(detections) {
  if (!Array.isArray(detections) || detections.length === 0) {
    return '';
  }

  // Sort by proximity: largest (box.y + box.h) first (closest to bottom),
  // break ties by score descending.
  const sorted = detections.slice().sort((a, b) => {
    const aProx = a.box.y + a.box.h;
    const bProx = b.box.y + b.box.h;
    if (bProx !== aProx) return bProx - aProx;
    return b.score - a.score;
  });

  const top = sorted.slice(0, 2);

  if (top.length === 1) {
    const { label, side } = top[0];
    return `A ${label}. To your ${side}.`;
  }

  // Two objects
  const [first, second] = top;
  return `A ${first.label} to your ${first.side} and a ${second.label} to your ${second.side}.`;
}
