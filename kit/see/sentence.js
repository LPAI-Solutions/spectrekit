/**
 * kit/see/sentence.js
 *
 * Build a short English sentence from a detection array.
 *
 * REQ-13: Sort by proximity (largest box.y + box.h first), then by score
 *         descending as a tie-breaker. Take at most 2 objects.
 * REQ-14: Article rule — "An"/"an" before vowel-initial labels (a e i o u,
 *         case-insensitive), "A"/"a" otherwise.
 *         Side-phrase rule — "in front of you" for side 'center';
 *         "to your <side>" for 'left' and 'right'.
 *         One object  → 'A <label>. To your <side>.'
 *                     / 'An <label>. In front of you.'
 *         Two objects → 'A <label> to your <side> and a <label> to your <side>.'
 * REQ-15: Empty array → ''.
 *
 * Pure, synchronous, deterministic. No I/O, no browser globals.
 *
 * REQ-38 (kit requirement of find-by-voice REQ-FV-27 – REQ-FV-30): every
 * label is passed through spokenName() from kit/see/spoken-names.js before
 * it is spoken, so 'tvmonitor' becomes 'TV' and 'diningtable' becomes
 * 'dining table'. The article is chosen from the SPOKEN name, so the output
 * is 'A TV' / 'A dining table' / 'A potted plant'.
 */

import { spokenName } from './spoken-names.js';

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

/**
 * Return "An" or "A" (or lowercase "an" / "a") based on the first character
 * of the label.
 *
 * @param {string} label
 * @param {boolean} [capitalise=false]
 * @returns {string}
 */
function article(label, capitalise = false) {
  const isVowel = VOWELS.has(label[0].toLowerCase());
  if (capitalise) return isVowel ? 'An' : 'A';
  return isVowel ? 'an' : 'a';
}

/**
 * Return the side phrase for a given side value.
 * 'center' → 'in front of you'
 * 'left'   → 'to your left'
 * 'right'  → 'to your right'
 *
 * @param {'left'|'center'|'right'} side
 * @returns {string}
 */
function sidePhrase(side) {
  if (side === 'center') return 'in front of you';
  return `to your ${side}`;
}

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
    const { label: rawLabel, side } = top[0];
    const label = spokenName(rawLabel);
    const art = article(label, true);
    const phrase = sidePhrase(side);
    // Capitalise first word of phrase: 'in front of you' → 'In front of you'
    const phraseCapital = phrase[0].toUpperCase() + phrase.slice(1);
    return `${art} ${label}. ${phraseCapital}.`;
  }

  // Two objects
  const [first, second] = top;
  return (
    `${article(spokenName(first.label), true)} ${spokenName(first.label)} ${sidePhrase(first.side)} ` +
    `and ${article(spokenName(second.label))} ${spokenName(second.label)} ${sidePhrase(second.side)}.`
  );
}
