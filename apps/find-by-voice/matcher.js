/**
 * apps/find-by-voice/matcher.js
 *
 * Transcript -> COCO class matching. Pure, synchronous, no I/O.
 *
 * Why fuzzy: Moonshine tiny measured 29.5 % word errors on a laptop
 * microphone (team, 2026-11-30), so an exact string match against the
 * 80 class names would fail on many real utterances (REQ-FV-16).
 *
 * Steps (design.md section 3.1):
 *   1. lower-case, split into letter-only tokens (punctuation is dropped)
 *   2. drop FILLER_WORDS; more than MAX_WORDS words left -> { tooLong: true }
 *   3. build candidates: every run of 1 to 3 neighbouring tokens, each
 *      also with a trailing plural "s" removed from its last token
 *   4. score each candidate against all class names and alias keys;
 *      exact match (ignoring spaces) scores 1. Class names also score by
 *      normalised Levenshtein similarity (only within a small edit budget
 *      for short words, see maxEdits) and by a sound-alike comparison.
 *      Alias keys score only by exact match or sound-alike.
 *   5. keep the best score per class; longer runs win ties, so
 *      "teddy bear" is not read as "bear"
 *      A single word in COMMON_WORDS (or its plural) only matches exactly.
 *   6. best class >= MIN_SCORE wins; ambiguous when the runner-up is
 *      within AMBIGUITY_TOLERANCE and the best is not an exact match
 *      (score below 1). Equal scores are therefore ambiguous.
 *
 * Labels are the raw detector labels (for example 'tvmonitor', 'sofa'); the
 * spoken form comes from kit/see/spoken-names.js and is not used here.
 */

/** Filler words removed from the transcript before matching. */
export const FILLER_WORDS = Object.freeze([
  'find', 'my', 'the', 'a', 'an', 'where', 'is', 'are',
  'look', 'for', 'show', 'me', 'please', 'can', 'you', 'i', 'want',
]);

/**
 * The 80 class labels of the basic detector (D-FINE COCO), raw spelling.
 *
 * kit/config.js holds model ids only and has no class list, and kit/ is
 * not edited by this task, so the list lives here. tests/ checks it
 * against kit/see/spoken-names.js.
 */
export const COCO_CLASSES = Object.freeze([
  'person', 'bicycle', 'car', 'motorbike', 'aeroplane', 'bus', 'train',
  'truck', 'boat', 'traffic light', 'fire hydrant', 'stop sign',
  'parking meter', 'bench', 'bird', 'cat', 'dog', 'horse', 'sheep',
  'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack', 'umbrella',
  'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard',
  'sports ball', 'kite', 'baseball bat', 'baseball glove', 'skateboard',
  'surfboard', 'tennis racket', 'bottle', 'wine glass', 'cup', 'fork',
  'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
  'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair',
  'sofa', 'pottedplant', 'bed', 'diningtable', 'toilet', 'tvmonitor',
  'laptop', 'mouse', 'remote', 'keyboard', 'cell phone', 'microwave',
  'oven', 'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase',
  'scissors', 'teddy bear', 'hair drier', 'toothbrush',
]);

/**
 * Alternative spoken names -> raw class label. Keys are lower case and
 * singular. Values must be members of COCO_CLASSES.
 */
export const ALIASES = Object.freeze({
  mug: 'cup',
  phone: 'cell phone',
  mobile: 'cell phone',
  'mobile phone': 'cell phone',
  cellphone: 'cell phone',
  smartphone: 'cell phone',
  couch: 'sofa',
  telly: 'tvmonitor',
  tv: 'tvmonitor',
  television: 'tvmonitor',
  'tv monitor': 'tvmonitor',
  monitor: 'tvmonitor',
  'potted plant': 'pottedplant',
  plant: 'pottedplant',
  'dining table': 'diningtable',
  table: 'diningtable',
  bike: 'bicycle',
  motorcycle: 'motorbike',
  airplane: 'aeroplane',
  plane: 'aeroplane',
  fridge: 'refrigerator',
  doughnut: 'donut',
});

/**
 * Words that moonshine-tiny produced for part of an object name, measured by
 * the team on 1 Dec 2026 (20 short sentences, one speaker, one Mac):
 *   "where is the couch"      -> "Where's the coach?"
 *   "where is my cell phone"  -> "Where is my cell for?" ("phone" became the
 *                                filler word "for" and is dropped)
 * Keys are lower case and singular. Values must be members of COCO_CLASSES.
 *
 * Unlike ALIASES these match EXACTLY only: they are not compared by sound.
 * A short key such as "cell" has the sound code "sl", and a sound match
 * would send "sail", "seal", "slow" and "silly" to cell phone.
 * Keys must not be class names, aliases, filler words or COMMON_WORDS.
 */
export const HEARD_AS = Object.freeze({
  coach: 'sofa',
  cell: 'cell phone',
});

/**
 * Common English words that are not objects. A word in this list (or its
 * plural, "thinks") is never matched fuzzily; it can only match a class
 * name or alias exactly. Without it, "about" reached "boat" and "think"
 * reached "sink" through sound or edit distance.
 * Must not contain class names or alias keys.
 */
export const COMMON_WORDS = Object.freeze([
  // function words
  'about', 'above', 'after', 'again', 'all', 'also', 'always', 'and', 'any',
  'because', 'before', 'below', 'between', 'both', 'but', 'by', 'did', 'do',
  'does', 'done', 'down', 'each', 'either', 'else', 'even', 'ever', 'every',
  'few', 'from', 'get', 'give', 'go', 'going', 'got', 'had', 'has', 'have',
  'he', 'her', 'here', 'him', 'his', 'how', 'if', 'in', 'into', 'it', 'its',
  'just', 'know', 'let', 'like', 'make', 'many', 'may', 'more', 'most',
  'much', 'must', 'never', 'new', 'not', 'now', 'of', 'off', 'on', 'once',
  'one', 'only', 'or', 'other', 'our', 'out', 'over', 'own', 'said', 'same',
  'say', 'see', 'she', 'should', 'so', 'some', 'still', 'such', 'than',
  'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'think',
  'this', 'those', 'through', 'to', 'too', 'under', 'until', 'up', 'us',
  'very', 'was', 'we', 'well', 'were', 'what', 'when', 'where', 'which',
  'while', 'who', 'why', 'will', 'with', 'would', 'yes', 'no', 'you', 'your',
  // greetings and replies
  'hello', 'hi', 'goodbye', 'welcome', 'thanks', 'thank', 'sorry', 'okay',
  'maybe', 'really', 'something', 'nothing', 'anything', 'everything',
  // common adjectives and nouns
  'bad', 'good', 'great', 'nice', 'fine', 'big', 'small', 'long', 'short',
  'cold', 'old', 'young', 'high', 'low', 'first', 'last', 'next', 'right',
  'left', 'beautiful', 'wonderful', 'yellow', 'sunshine', 'water', 'hand',
  'music', 'light', 'people', 'thing', 'things', 'time', 'day', 'night',
  'morning', 'evening', 'home', 'house', 'work',
  // "plan" sounds like "plane": "bordered plan" (potted plant) reached
  // aeroplane at 0.85 (team, 1 Dec 2026)
  'plan',
  // days and times
  'today', 'tomorrow', 'yesterday', 'weekend', 'holiday', 'week', 'year',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  'sunday',
  // common verbs
  'cut', 'can', 'help', 'need', 'come', 'came', 'went', 'tell', 'ask',
  'call', 'start', 'keep', 'put', 'run', 'walk', 'talk', 'speak', 'listen',
  'hear', 'play', 'read', 'write', 'eat', 'drink', 'sleep', 'feel', 'try',
  'use', 'turn', 'open', 'close', 'move', 'wait', 'bring',
]);

/**
 * Longest input the matcher considers: the number of words left after
 * FILLER_WORDS are dropped. Longer input is free text, which gave false
 * matches (team, 1 Dec 2026: "can" in a long sentence matched "car" at
 * 0.67), so matchClass returns { tooLong: true } instead (REQ-FV-45).
 */
export const MAX_WORDS = 6;

/** Lowest similarity that still counts as a match. */
export const MIN_SCORE = 0.45;
/** Top two classes closer than this are ambiguous (unless the top is exact). */
export const AMBIGUITY_TOLERANCE = 0.15;
/**
 * Kept for compatibility. Ambiguity no longer depends on it: a best score
 * below 1 (not an exact class or alias match) is ambiguous whenever the
 * runner-up is within AMBIGUITY_TOLERANCE, so equal scores always are.
 */
export const CONFIRM_SCORE = 0.8;

const MAX_ALTERNATIVES = 3;
const MAX_SPAN = 3;
const PHONETIC_SCORE = 0.85;

const FILLER_SET = new Set(FILLER_WORDS);
const COMMON_SET = new Set(COMMON_WORDS);

/** True for a word, or its plural, in COMMON_WORDS. */
function isCommonWord(word) {
  return (
    COMMON_SET.has(word) ||
    (word.length > 1 && word.endsWith('s') && COMMON_SET.has(word.slice(0, -1)))
  );
}

// ─── Similarity helpers ─────────────────────────────────────────────────────

/** Edit distance between two strings. */
function levenshtein(a, b) {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1);
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Small sound-alike code (a simplified metaphone): digraph and soft/hard
 * c and g rules, voiced and unvoiced pairs merged (b/p, d/t, g/k, v/f),
 * vowels, h, w, y dropped after the first letter, repeats collapsed.
 */
function phoneticCode(text) {
  let s = text.replace(/[^a-z]/g, '');
  s = s
    .replace(/^(kn|gn|pn|wr)/, (m) => m[1])
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/g(?=[eiy])/g, 'j')
    .replace(/b/g, 'p')
    .replace(/d/g, 't')
    .replace(/g/g, 'k')
    .replace(/v/g, 'f');
  const first = s.slice(0, 1);
  const rest = s.slice(1).replace(/[aeiouyhw]/g, '');
  return (first + rest).replace(/(.)\1+/g, '$1');
}

/** Candidate index entries: every class name and every alias key. */
const ENTRIES = [
  ...COCO_CLASSES.map((text) => ({ text, cls: text, isAlias: false })),
  ...Object.entries(ALIASES).map(([text, cls]) => ({
    text, cls, isAlias: true,
  })),
  ...Object.entries(HEARD_AS).map(([text, cls]) => ({
    text, cls, isAlias: true, exactOnly: true,
  })),
].map((e) => {
  const compact = e.text.replace(/ /g, '');
  return { ...e, compact, code: phoneticCode(compact) };
});

const CLASS_INDEX = new Map(COCO_CLASSES.map((c, i) => [c, i]));

/**
 * Most edits the fuzzy comparison accepts for a pair whose longer side has
 * maxLen letters. Short words get little room, so a common word such as
 * "can" or "hand" does not turn into a class name by one or two slips.
 * Longer pairs are limited by MIN_SCORE alone.
 */
function maxEdits(maxLen) {
  if (maxLen <= 4) return 1;
  if (maxLen <= 7) return 2;
  return Infinity;
}

/**
 * Similarity in [0, 1] between a candidate (spaces removed) and an entry.
 * Candidates shorter than 3 letters must match exactly.
 *
 * Class names are compared by edit distance (within maxEdits) and by
 * sound. Alias keys are informal words, so they match only exactly or by
 * sound: a fuzzy match against them let "hello" reach "telly" (0.6).
 */
function similarity(compact, entry, exactOnly) {
  if (compact === entry.compact) return 1;
  if (exactOnly || entry.exactOnly || compact.length < 3) return 0;
  const code = phoneticCode(compact);
  const sounds = code.length >= 2 && code === entry.code;
  let score = 0;
  if (!entry.isAlias) {
    const maxLen = Math.max(compact.length, entry.compact.length);
    const dist = levenshtein(compact, entry.compact);
    if (dist <= maxEdits(maxLen)) score = 1 - dist / maxLen;
  }
  return sounds ? Math.max(score, PHONETIC_SCORE) : score;
}

// ─── Candidate building ─────────────────────────────────────────────────────

/** Letter-only lower-case tokens. */
function tokenize(text) {
  return text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/**
 * `common` is true for a single common word; such a candidate may only
 * match exactly.
 * @returns {{compact: string, span: number, common: boolean}[]}
 */
function buildCandidates(tokens) {
  const out = [];
  for (let n = 1; n <= MAX_SPAN; n++) {
    for (let i = 0; i + n <= tokens.length; i++) {
      const words = tokens.slice(i, i + n);
      const last = words[n - 1];
      const common = n === 1 && isCommonWord(last);
      out.push({ compact: words.join(''), span: n, common });
      if (last.length > 1 && last.endsWith('s')) {
        const stripped = [...words.slice(0, n - 1), last.slice(0, -1)];
        out.push({ compact: stripped.join(''), span: n, common });
      }
    }
  }
  return out;
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * @typedef {Object} MatchResult
 * @property {string} cls  raw class label, for example 'cup' or 'tvmonitor'
 * @property {number} score  similarity in [0, 1]
 * @property {{cls: string, score: number}[]} alternatives  runner-ups, best first
 * @property {boolean} ambiguous
 */

/**
 * Match a transcript against the 80 class names and the alias table.
 *
 * @param {string} transcript
 * @returns {MatchResult|{tooLong: true}|null} null when nothing reaches
 *   MIN_SCORE; { tooLong: true } (no cls) when more than MAX_WORDS words
 *   remain after dropping FILLER_WORDS
 */
export function matchClass(transcript) {
  if (typeof transcript !== 'string') return null;
  const tokens = tokenize(transcript).filter((t) => !FILLER_SET.has(t));
  if (tokens.length === 0) return null;
  if (tokens.length > MAX_WORDS) return { tooLong: true };

  /** @type {Map<string, {score: number, span: number}>} */
  const best = new Map();
  for (const cand of buildCandidates(tokens)) {
    for (const entry of ENTRIES) {
      const score = similarity(cand.compact, entry, cand.common);
      if (score < MIN_SCORE) continue;
      const cur = best.get(entry.cls);
      if (
        !cur ||
        score > cur.score ||
        (score === cur.score && cand.span > cur.span)
      ) {
        best.set(entry.cls, { score, span: cand.span });
      }
    }
  }
  if (best.size === 0) return null;

  const ranked = [...best.entries()]
    .map(([cls, v]) => ({ cls, score: v.score, span: v.span }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.span - a.span ||
        CLASS_INDEX.get(a.cls) - CLASS_INDEX.get(b.cls),
    );

  const [top, ...rest] = ranked;
  const alternatives = rest
    .slice(0, MAX_ALTERNATIVES)
    .map(({ cls, score }) => ({ cls, score }));
  const ambiguous =
    alternatives.length > 0 &&
    top.score < 1 &&
    top.score - alternatives[0].score <= AMBIGUITY_TOLERANCE;

  return { cls: top.cls, score: top.score, alternatives, ambiguous };
}
