/**
 * apps/find-by-voice/lights-out.js — Lights Out, the pure part (task 16,
 * design §15).
 *
 * Lights Out is an optional way to search with the screen off: a black layer
 * covers the page while the app speaks the directions and plays the guiding
 * sound. The app never needed the screen. Nothing here touches the DOM, the
 * network or storage; main.js applies the results.
 *
 * Events:
 *   start      the layer is shown (after the spoken sentence)
 *   detection  the target was found or its side changed; nothing changes
 *   centred    the target is centred; the layer goes, the search goes on
 *   button     the user activated a button; the layer goes, the search goes on
 *   timeout    the cycle ended with a message; the layer goes
 *   escape     the user cancelled (Escape, voice word, Stop); the layer goes
 *   error      an error message is shown; the layer goes
 *
 * → REQ-FV-55 – REQ-FV-58, P-FV-LO-1, P-FV-LO-2
 */

export const LIGHTS_EVENTS = Object.freeze([
  'start', 'detection', 'centred', 'timeout', 'escape', 'button', 'error',
]);

/** Events that remove the layer. */
export const ENDING_EVENTS = Object.freeze([
  'centred', 'timeout', 'escape', 'button', 'error',
]);

/** Events that also end the search itself (the others leave it running). */
export const CYCLE_ENDING_EVENTS = Object.freeze(['timeout', 'escape', 'error']);

/** @returns {{shown: boolean, running: boolean}} */
export function initialLightsState() {
  return { shown: false, running: false };
}

/**
 * The layer is shown only between a start and the first ending event. A start
 * while a Lights Out search still runs (after "centred" or "button" the
 * search goes on with the screen on) is ignored.
 *
 * @param {{shown: boolean, running: boolean}} state
 * @param {string} event one of LIGHTS_EVENTS
 * @returns {{shown: boolean, running: boolean}} a new object
 */
export function reduceLights(state, event) {
  switch (event) {
    case 'start':
      return state.running ? { ...state } : { shown: true, running: true };
    case 'centred':
    case 'button':
      return { shown: false, running: state.running };
    case 'timeout':
    case 'escape':
    case 'error':
      return { shown: false, running: false };
    default: // 'detection' and anything unknown
      return { ...state };
  }
}

/**
 * The settings a Lights Out search runs with. The screen comes back when the
 * guiding sound reports the centred object, and that needs speech and the
 * guiding sound, so when either is off both are on for this search.
 *
 * @param {{speak: boolean, guidance: boolean}} user the user's settings
 * @returns {{overridden: boolean, effective: {speak: boolean, guidance: boolean}}}
 */
export function planLightsSettings(user) {
  const speak = Boolean(user?.speak);
  const guidance = Boolean(user?.guidance);
  if (speak && guidance) return { overridden: false, effective: { speak, guidance } };
  return { overridden: true, effective: { speak: true, guidance: true } };
}
