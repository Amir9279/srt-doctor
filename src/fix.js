import { check, repeatedRuns } from "./check.js";
import { decodeEntities, stripTags, textLength, tidy } from "./text.js";

const MIN_ROOM = 100; // ms; an overlapping cue squeezed below this is joined to the next one

/** Pieces of one sentence (word-by-word subtitles) share a line; anything else gets its own. */
function joinTexts(a, b) {
  const oneLine = !/\n|[.!?…؟۔।。！？]["'”’]*$/.test(a) && !b.includes("\n") && textLength(a) + textLength(b) < 42;
  return a + (oneLine ? " " : "\n") + b;
}

/** A comfortable time on screen for a text, used only when the file has no usable end time. */
const guessDuration = (text) => Math.min(5000, Math.max(700, Math.round((textLength(text) / 17) * 1000)));

/**
 * Repairs a parsed document. Returns { doc, changes }: a new document and how many times each
 * repair was made. Options: gap (ms left between overlapping cues), keepTags, dedupe.
 */
export function fix(doc, { gap = 1, keepTags = false, dedupe = false } = {}) {
  const vtt = doc.format === "vtt";
  const changes = {};
  const did = (what, n = 1) => {
    if (n) changes[what] = (changes[what] || 0) + n;
  };

  let cues = doc.cues.map((c) => {
    let text = c.text;
    if (!keepTags && !vtt) {
      const plain = stripTags(text);
      if (plain !== text) did("tagsRemoved");
      text = decodeEntities(plain);
    }
    const clean = tidy(text);
    if (clean !== text || c.notes.includes("blank-line")) did("textCleaned");
    return { ...c, text: clean, notes: [] };
  });

  // empty cues
  let before = cues.length;
  cues = cues.filter((c) => tidy(stripTags(c.text)));
  did("emptyRemoved", before - cues.length);

  if (dedupe) {
    const drop = new Set();
    for (const [a, b] of repeatedRuns(cues)) for (let i = a + 1; i <= b; i++) drop.add(i);
    did("repeatsRemoved", drop.size);
    cues = cues.filter((_, i) => !drop.has(i));
  }

  // times that are missing or impossible
  let lastEnd = 0;
  for (const c of cues) {
    const was = `${c.start} ${c.end}`;
    if (c.start === null) c.start = c.end === null ? lastEnd : Math.min(c.end, Math.max(lastEnd, c.end - guessDuration(c.text)));
    c.start = Math.max(0, c.start);
    if (c.end === null || c.end <= c.start) c.end = c.start + guessDuration(c.text);
    if (was !== `${c.start} ${c.end}`) did("timesRepaired");
    lastEnd = c.end;
  }

  const moved = cues.filter((c, i) => i && c.start < cues[i - 1].start).length;
  if (moved) {
    did("reordered", moved);
    cues.sort((a, b) => a.start - b.start);
  }

  // overlaps: end the first cue earlier; if there is no room for that, show both texts together
  const out = [];
  for (const c of cues) {
    let cur = c;
    let prev = out[out.length - 1];
    while (prev && prev.end > cur.start) {
      if (prev.text === cur.text && prev.start === cur.start) {
        did("duplicatesRemoved");
      } else if (cur.start - gap - prev.start >= MIN_ROOM) {
        prev.end = cur.start - gap;
        did("overlapsFixed");
        break;
      } else {
        did("overlapsMerged");
      }
      const text = prev.text === cur.text ? prev.text : joinTexts(prev.text, cur.text);
      cur = { ...prev, text, end: Math.max(prev.end, cur.end) };
      out.pop();
      prev = out[out.length - 1];
    }
    out.push(cur);
  }

  if (!vtt) did("renumbered", out.filter((c, i) => c.index !== i + 1).length);
  out.forEach((c, i) => (c.index = i + 1));
  if (doc.encoding !== "utf-8" || doc.bom) did("encodingFixed");
  if (doc.mojibake) did("lettersRepaired");
  if (doc.newline !== "lf") did("newlinesFixed");
  const syntax = new Set(["bad-timestamp", "timestamp-format", "missing-arrow"]);
  did("timingLinesRewritten", doc.cues.filter((c) => c.notes.some((n) => syntax.has(n))).length);
  if (doc.notes.length) did("junkRemoved");

  return { doc: cleanDoc(doc, out), changes };
}

/** A document whose cues are known to be good and that will be saved as UTF-8 with LF. */
export function cleanDoc(doc, cues) {
  return { ...doc, encoding: "utf-8", bom: false, validEncoding: true, newline: "lf", mojibake: false, notes: [], cues };
}

/** Commands that move or cut time need sane input: this is true when `fix` has to run first. */
export const needsFix = (doc) =>
  check(doc).issues.some((i) => ["bad-timestamp", "negative-time", "negative-duration", "zero-duration", "out-of-order", "overlap", "empty-text"].includes(i.code));
