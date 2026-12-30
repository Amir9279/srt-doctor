import { joinWords, stripTags, textLength, tidy, words } from "./text.js";

const renumber = (cues) => cues.map((c, i) => ({ ...c, index: i + 1, notes: [] }));

/**
 * Shares a cue's time between texts in proportion to their length. The pieces touch each other,
 * and the first start and the last end stay exactly where they were.
 */
function share(cue, texts) {
  const total = cue.end - cue.start;
  const weights = texts.map((t) => Math.max(1, textLength(t)));
  const sum = weights.reduce((a, b) => a + b, 0);
  let used = 0;
  let start = cue.start;
  return texts.map((text, i) => {
    used += weights[i];
    const left = texts.length - 1 - i;
    // every piece gets at least 1 ms, also when many pieces share very little time
    const end = Math.max(start + 1, Math.min(cue.end - left, cue.start + Math.round((total * used) / sum)));
    const piece = { ...cue, text, start, end };
    start = end;
    return piece;
  });
}

const SENTENCE_END = /[.!?…؟۔।。！？]["'”’»)\]]*$/;

/** Even groups of at most `max` words: 5 words with max 4 become 3 + 2, not 4 + 1. */
function groups(list, max) {
  const n = Math.ceil(list.length / max);
  const out = [];
  for (let i = 0, from = 0; i < n; i++) {
    const size = Math.ceil((list.length - from) / (n - i));
    out.push(list.slice(from, from + size));
    from += size;
  }
  return out;
}

/** Shorts / Reels captions: cues of at most `maxWords` words. A caption never crosses a sentence end. */
export function split(cues, { maxWords = 4 } = {}) {
  if (!(Number.isInteger(maxWords) && maxWords > 0)) throw new RangeError("maxWords must be a whole number above 0");
  return renumber(
    cues.flatMap((c) => {
      const all = words(tidy(stripTags(c.text)));
      if (all.length <= maxWords) return [c];
      const sentences = [[]];
      all.forEach((w, i) => {
        sentences[sentences.length - 1].push(w);
        if (SENTENCE_END.test(w.text) && i < all.length - 1) sentences.push([]);
      });
      const texts = sentences.flatMap((s) => groups(s, maxWords)).map(joinWords);
      return texts.length > c.end - c.start ? [c] : share(c, texts);
    }),
  );
}

const lineLength = (list) => textLength(joinWords(list));

function greedy(list, max) {
  const lines = [[]];
  for (const w of list) {
    const line = lines[lines.length - 1];
    if (line.length && lineLength([...line, w]) > max) lines.push([w]);
    else line.push(w);
  }
  return lines;
}

/** Breaks words into the fewest lines that fit, then evens out their lengths. */
function balance(list, max) {
  const count = greedy(list, max).length;
  if (count === 1) return joinWords(list);
  const longest = Math.max(max, ...list.map((w) => lineLength([w])));
  let lo = 1;
  let hi = longest;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (greedy(list, mid).length <= count) hi = mid;
    else lo = mid + 1;
  }
  return greedy(list, lo).map(joinWords).join("\n");
}

/** Re-breaks long lines without cutting words. Text that needs more than `maxLines` becomes several cues. */
export function wrap(cues, { maxChars = 42, maxLines = 2 } = {}) {
  for (const [k, v] of Object.entries({ maxChars, maxLines })) {
    if (!(Number.isInteger(v) && v > 0)) throw new RangeError(`${k} must be a whole number above 0`);
  }
  return renumber(
    cues.flatMap((c) => {
      const lines = c.text.split("\n");
      if (lines.length <= maxLines && lines.every((l) => textLength(l) <= maxChars)) return [c];
      const list = words(tidy(stripTags(c.text)));
      const rows = greedy(list, maxChars);
      if (rows.length <= maxLines) return [{ ...c, text: balance(list, maxChars) }];
      const texts = [];
      for (let i = 0; i < rows.length; i += maxLines) texts.push(balance(rows.slice(i, i + maxLines).flat(), maxChars));
      return texts.length > c.end - c.start ? [{ ...c, text: balance(list, maxChars) }] : share(c, texts);
    }),
  );
}

/** Joins cues shorter than `minDuration` to the nearest neighbour that is at most `maxGap` away. */
export function merge(cues, { minDuration = 300, maxGap = 250 } = {}) {
  const out = cues.map((c) => ({ ...c }));
  for (let i = 0; i < out.length; ) {
    const c = out[i];
    if (c.end - c.start >= minDuration) {
      i++;
      continue;
    }
    const gapNext = i + 1 < out.length ? out[i + 1].start - c.end : Infinity;
    const gapPrev = i > 0 ? c.start - out[i - 1].end : Infinity;
    if (Math.min(gapNext, gapPrev) > maxGap) {
      i++;
      continue;
    }
    const a = gapNext <= gapPrev ? i : i - 1;
    const [x, y] = [out[a], out[a + 1]];
    out.splice(a, 2, { ...x, end: Math.max(x.end, y.end), text: joinWords([...words(x.text), ...words(y.text)]) });
    i = a; // the joined cue may still be too short
  }
  return renumber(out);
}

/** Applies new = old * scale + offset to cues that start at or after `from`. Cues that end before 0 are dropped. */
function retime(cues, scale, offset, from = 0) {
  const move = (t) => Math.round(t * scale + offset);
  return renumber(
    cues
      .map((c) => (c.start < from ? c : { ...c, start: Math.max(0, move(c.start)), end: move(c.end) }))
      .filter((c) => c.end > 0),
  );
}

/** Moves cues by `offset` ms (negative = earlier), optionally only those that start at or after `from`. */
export function shift(cues, { offset, from = 0 }) {
  if (!Number.isFinite(offset)) throw new RangeError("offset must be a number of milliseconds");
  return retime(cues, 1, offset, from);
}

/**
 * Repairs subtitles that drift more and more. `points` are two pairs [time in the file, correct time] in ms.
 */
export function sync(cues, points) {
  const [[a, a2], [b, b2]] = points;
  const scale = (b2 - a2) / (b - a);
  if (!(Number.isFinite(scale) && scale > 0)) throw new RangeError("sync needs two different points in the same order");
  return retime(cues, scale, a2 - a * scale);
}
