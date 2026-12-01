/**
 * kit/see/spoken-names.js
 *
 * Shared spoken-names table for the 80 D-FINE / COCO class labels.
 *
 * REQ-FV-27 / REQ-38: D-FINE's id2label uses VOC-style spellings for six
 * classes: motorbike, aeroplane, sofa, pottedplant, diningtable, tvmonitor.
 * Three of those are not natural English when spoken ("A diningtable",
 * "A tvmonitor", "A pottedplant"), so they are mapped here. The other three
 * (motorbike, aeroplane, sofa) are acceptable spoken forms and pass through
 * unchanged (REQ-FV-29). All other 74 COCO class names also pass through.
 *
 * This table is the authoritative source; neither app contains its own
 * inline mapping (REQ-FV-28). Both Haunted Mirror and Find by Voice use
 * spokenName() for every user-facing label.
 *
 * Pure, synchronous. No imports, no I/O, no state.
 */

/**
 * Raw D-FINE label → spoken (natural English) name.
 * Frozen so callers cannot accidentally mutate the shared table.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const SPOKEN_NAMES = Object.freeze({
  pottedplant: 'potted plant',
  diningtable: 'dining table',
  tvmonitor: 'TV',
});

/**
 * The VOC-style spellings that must never reach the user as-is
 * (REQ-FV-27). Used by the property tests to prove spokenName() never
 * emits them.
 *
 * @type {ReadonlyArray<string>}
 */
export const VOC_SPELLINGS = Object.freeze([
  'pottedplant',
  'diningtable',
  'tvmonitor',
]);

/**
 * Return the spoken (natural English) name for a raw detection label.
 *
 * Labels without an entry in SPOKEN_NAMES — including motorbike,
 * aeroplane, sofa, and the 74 usual COCO names — are returned unchanged.
 *
 * @param {string} label - raw D-FINE label string, e.g. 'tvmonitor'
 * @returns {string} the spoken name, e.g. 'TV'; the label itself when
 *                  no mapping exists
 */
export function spokenName(label) {
  const mapped = SPOKEN_NAMES[label];
  return mapped === undefined ? label : mapped;
}
