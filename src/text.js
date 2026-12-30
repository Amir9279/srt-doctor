// Text helpers: decoding, mojibake repair, clean-up, measuring and word splitting.

const TAG = /<\/?(?:i|b|u|s|em|strong|font|span|br|c|v|ruby|rt|lang)(?:[\s./][^<>]*)?>/gi;
const VTT_TIME_TAG = /<\d{2,}(?::\d{2}){1,2}\.\d{3}>/g;
const ASS_TAG = /\{\\[^{}]*\}/g;
const ENTITIES = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', apos: "'", lrm: "\u200e", rlm: "\u200f" };

// U+200C and U+200D stay: Urdu, Persian, Hindi and emoji need them. So do direction marks.
// eslint-disable-next-line no-control-regex
const JUNK = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u2060\ufeff\ufffd]/g;
const SPACES = /[ \t\u00a0\u2000-\u200a\u202f\u3000]+/g;

/** Bytes -> { text, encoding, bom, valid }. `valid` is false when a legacy encoding had to be guessed. */
export function decode(input, encoding) {
  if (typeof input === "string") {
    const bom = input.startsWith("\ufeff");
    return { text: bom ? input.slice(1) : input, encoding: "utf-8", bom, valid: true };
  }
  const b = input;
  const read = (enc, from = 0, fatal = false) => new TextDecoder(enc, { fatal, ignoreBOM: true }).decode(b.subarray(from));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: read("utf-8", 3), encoding: "utf-8", bom: true, valid: true };
  if (b[0] === 0xff && b[1] === 0xfe) return { text: read("utf-16le", 2), encoding: "utf-16le", bom: true, valid: true };
  if (b[0] === 0xfe && b[1] === 0xff) return { text: read("utf-16be", 2), encoding: "utf-16be", bom: true, valid: true };
  if (encoding) return { text: read(encoding), encoding: encoding.toLowerCase(), bom: false, valid: true };
  try {
    return { text: read("utf-8", 0, true), encoding: "utf-8", bom: false, valid: true };
  } catch {
    return { text: read("windows-1252"), encoding: "windows-1252", bom: false, valid: false };
  }
}

const toByte = new Map();
for (let i = 0x80; i < 0x100; i++) toByte.set(new TextDecoder("windows-1252").decode(Uint8Array.of(i)), i);
const HIGH_RUN = new RegExp(`[${[...toByte.keys()].join("")}]+`, "g");
const strict = new TextDecoder("utf-8", { fatal: true });

/**
 * Repairs UTF-8 that was once read as Windows-1252 ("donâ€™t", "Ø³Ù„Ø§Ù…").
 * All or nothing: a real accented letter anywhere means the text is fine, so nothing is touched.
 */
export function repairMojibake(text) {
  let found = false;
  let genuine = false;
  const out = text.replace(HIGH_RUN, (run) => {
    const bytes = Uint8Array.from(run, (ch) => toByte.get(ch));
    if (!bytes.some((x) => x >= 0xc0)) return run; // lone quotes, dashes, symbols
    try {
      const fixed = strict.decode(bytes);
      found = true;
      return fixed;
    } catch {
      genuine = true;
      return run;
    }
  });
  return found && !genuine ? out : text;
}

export const stripTags = (s) =>
  s.replace(/<br\s*\/?>/gi, "\n").replace(TAG, "").replace(VTT_TIME_TAG, "").replace(ASS_TAG, "");

export const hasTags = (s) => stripTags(s) !== s;

export const decodeEntities = (s) =>
  s.replace(/&(amp|lt|gt|nbsp|quot|apos|lrm|rlm|#39);/g, (_, n) => (n === "#39" ? "'" : ENTITIES[n]));

/** Removes invisible junk, extra spaces and empty lines. */
export function tidy(text) {
  return text
    .replace(JUNK, "")
    .split("\n")
    .map((l) => l.replace(SPACES, " ").trim())
    .filter(Boolean)
    .join("\n");
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Visible characters: tags do not count, and an emoji or a letter with marks counts once. */
export function textLength(s) {
  const plain = stripTags(s).replace(/\n/g, " ");
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(plain)) return plain.length;
  let n = 0;
  for (const _ of graphemes.segment(plain)) n++;
  return n;
}

const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });

/** Words as { text, glue }. `glue` is what joins the word to the one before it ("" in Chinese, Thai, ...). */
export function words(text) {
  const out = [];
  for (const chunk of text.split(/\s+/).filter(Boolean)) {
    if (!NO_SPACES.test(chunk)) {
      out.push({ text: chunk, glue: " " });
      continue;
    }
    let first = true;
    for (const { segment, isWordLike } of wordSegmenter.segment(chunk)) {
      if (!isWordLike && !first) out[out.length - 1].text += segment;
      else out.push({ text: segment, glue: first ? " " : "" });
      first = false;
    }
  }
  return out;
}

export const joinWords = (list) => list.map((w, i) => (i ? w.glue : "") + w.text).join("");
