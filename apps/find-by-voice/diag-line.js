/**
 * apps/find-by-voice/diag-line.js: what the app sees and says, as one line of
 * text (pure). Shown only with ?diag=1 in the page address, so a tester can
 * tell a wrong side from a late announcement. Shown only: never spoken, not
 * stored, not sent, no picture in it.
 *
 * Team addition 4 Dec 2026, outside Kiro, with our AI assistant.
 */

const SIDES = Object.freeze({ left: 'left', center: 'front', right: 'right' });
const side = (s) => SIDES[s] ?? 'none';
const ms = (v) => (Number.isFinite(v) ? `${Math.round(v)} ms` : 'unknown');

/**
 * @param {object} d
 * @param {number|null} [d.cx]        centre of the object, 0 (left edge of the
 *   camera picture) to 1; null when it was not in the last picture
 * @param {string|null} [d.side]      side in this one picture, as the user sees it
 * @param {string|null} [d.stable]    side the app relies on
 * @param {boolean} [d.mirrored]      left and right are swapped
 * @param {string|null} [d.reported]  facingMode the camera reports
 * @param {string|null} [d.said]      side whose announcement started last
 * @param {number|null} [d.gapMs]     time between the last two pictures
 * @param {number|null} [d.maxGapMs]  longest such time in this search
 * @returns {string}
 */
export function formatDiagLine(d = {}) {
  const at = Number.isFinite(d.cx)
    ? `object at ${Math.round(d.cx * 100)} % of the picture (0 = left edge)`
    : 'object not in the picture';
  return [
    `Test: ${at}`,
    `side now: ${side(d.side)}`,
    `stable side: ${side(d.stable)}`,
    `swapped: ${d.mirrored ? 'yes' : 'no'} (camera reports ${d.reported || 'nothing'})`,
    `last said: ${side(d.said)}`,
    `time between pictures: ${ms(d.gapMs)}, longest ${ms(d.maxGapMs)}`,
  ].join(' · ');
}
