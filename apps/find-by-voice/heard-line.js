/**
 * apps/find-by-voice/heard-line.js: the "I heard" line (task 20, pure).
 *
 * When a listen matches no class, the page shows what the speech model
 * returned, so a tester can tell "heard nothing" from "heard the wrong
 * words". With ?diag=1 in the page address the line also ends with two
 * numbers of that listen, made by kit/hear: the seconds of sound and the
 * peak level as a whole percent.
 *
 * No DOM, no state and no imports here; the line is built as a string and
 * ui.js sets it as text. The line is shown only (never spoken, never kept).
 *
 * → REQ-FV-65, AC-FV-76, AC-FV-77, P-FV-12
 */

export const HEARD_PREFIX = 'I heard: ';
export const HEARD_NOTHING = 'I heard: nothing.';
/** Longest transcript shown, in characters; more is cut and gets "…". */
export const HEARD_MAX_CHARS = 80;

/**
 * True when the query string has diag=1 (and not diag=10 or xdiag=1).
 * The caller reads location.search once and keeps nothing.
 *
 * @param {unknown} search e.g. "?diag=1"
 * @returns {boolean}
 */
export function parseDiagSwitch(search) {
  if (typeof search !== 'string') return false;
  try {
    return new URLSearchParams(search).get('diag') === '1';
  } catch {
    return false;
  }
}

function seconds(value) {
  return (Number.isFinite(value) && value > 0 ? value : 0).toFixed(1);
}

function percent(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * The line to show for one listen that matched nothing.
 *
 * @param {unknown} transcript what the speech model returned
 * @param {{ durationS?: number, peakPct?: number }|null} measured the two
 *   numbers of that listen with ?diag=1, otherwise null
 * @returns {string}
 */
export function formatHeardLine(transcript, measured = null) {
  const text = typeof transcript === 'string' ? transcript : '';
  let line;
  if (text.trim() === '') {
    line = HEARD_NOTHING;
  } else {
    // Code points, so a cut never splits a surrogate pair.
    const chars = Array.from(text);
    line = HEARD_PREFIX + (chars.length > HEARD_MAX_CHARS
      ? `${chars.slice(0, HEARD_MAX_CHARS).join('')}…`
      : text);
  }
  if (measured) {
    line += ` (${seconds(measured.durationS)} s of sound, level ${percent(measured.peakPct)} %)`;
  }
  return line;
}
