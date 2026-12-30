import { decodeEntities, hasTags, stripTags, textLength, tidy } from "./text.js";
import { formatTime } from "./time.js";

export const DEFAULTS = {
  maxChars: 42, // characters per line
  maxLines: 2,
  maxCps: 20, // reading speed, characters per second
  minDuration: 300, // ms; shorter cues flicker
  repeat: 3, // same text this many times in a row = probably a Whisper loop
};

/** Every code that `check` can report. `fix` = the command that repairs it. */
export const RULES = {
  "no-cues": { severity: "error", fix: null },
  encoding: { severity: "error", fix: "fix" },
  mojibake: { severity: "error", fix: "fix" },
  "broken-character": { severity: "error", fix: "fix" },
  junk: { severity: "error", fix: "fix" },
  "bad-timestamp": { severity: "error", fix: "fix" },
  "timestamp-format": { severity: "error", fix: "fix" },
  "missing-arrow": { severity: "error", fix: "fix" },
  "negative-time": { severity: "error", fix: "fix" },
  "negative-duration": { severity: "error", fix: "fix" },
  "zero-duration": { severity: "error", fix: "fix" },
  "out-of-order": { severity: "error", fix: "fix" },
  overlap: { severity: "error", fix: "fix" },
  "missing-index": { severity: "error", fix: "fix" },
  sequence: { severity: "error", fix: "fix" },
  "empty-text": { severity: "error", fix: "fix" },
  "blank-line": { severity: "error", fix: "fix" },
  bom: { severity: "warning", fix: "fix" },
  "mixed-newlines": { severity: "warning", fix: "fix" },
  tags: { severity: "warning", fix: "fix" },
  spaces: { severity: "warning", fix: "fix" },
  "repeated-text": { severity: "warning", fix: "fix --dedupe" },
  "long-line": { severity: "warning", fix: "wrap" },
  "too-many-lines": { severity: "warning", fix: "wrap" },
  "too-fast": { severity: "warning", fix: null },
  "short-duration": { severity: "warning", fix: "merge" },
  crlf: { severity: "info", fix: "fix" },
};

const same = (a, b) => a.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim() === b.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** Runs of `min` or more cues in a row with the same words: [[from, to], ...]. */
export function repeatedRuns(cues, min = DEFAULTS.repeat) {
  const runs = [];
  for (let i = 0; i < cues.length; ) {
    let j = i;
    while (j + 1 < cues.length && cues[i].text && same(cues[i].text, cues[j + 1].text)) j++;
    if (j - i + 1 >= min) runs.push([i, j]);
    i = j + 1;
  }
  return runs;
}

/** Looks for problems in a parsed document. Changes nothing. */
export function check(doc, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const vtt = doc.format === "vtt";
  const issues = [];
  const add = (code, message, cueNo = null, line = null) => {
    const { severity, fix } = RULES[code];
    issues.push({ code, severity, message, cue: cueNo, line, fix });
  };

  if (!doc.cues.length) add("no-cues", "No subtitles found in this file");
  if (!doc.validEncoding) add("encoding", `Not UTF-8. It was read as ${doc.encoding}; use --encoding if the letters look wrong`);
  else if (doc.encoding !== "utf-8") add("encoding", `Encoding is ${doc.encoding}, not UTF-8`);
  if (doc.mojibake) add("mojibake", 'Garbled UTF-8 letters (like "donâ€™t")');
  if (doc.bom && doc.encoding === "utf-8") add("bom", "UTF-8 byte order mark (BOM) at the start");
  if (doc.newline === "mixed") add("mixed-newlines", "Windows and Linux line endings are mixed");
  else if (doc.newline !== "lf") add("crlf", `Line endings are ${doc.newline.toUpperCase()}`);
  if (doc.cues.length) for (const n of doc.notes) add(n.code, "Text before the first subtitle", null, n.line);

  let prev = null;
  let number = 0; // the last number seen, so one gap is reported once
  doc.cues.forEach((c, i) => {
    const n = i + 1;
    const at = (code, message) => add(code, message, n, c.line);
    if (c.notes.includes("bad-timestamp")) at("bad-timestamp", "Timing line cannot be read");
    if (c.notes.includes("timestamp-format")) at("timestamp-format", "Timing is not written as 00:00:00,000 --> 00:00:00,000");
    if (c.notes.includes("missing-arrow")) at("missing-arrow", 'No "-->" between the times');
    if (!vtt) {
      if (c.index === null) at("missing-index", `Number ${number + 1} is missing`);
      else if (c.index !== number + 1) at("sequence", `Number is ${c.index}, expected ${number + 1}`);
      number = c.index ?? number + 1;
    }

    const { start, end } = c;
    if (start !== null && end !== null) {
      const ms = end - start;
      if (start < 0 || end < 0) at("negative-time", "Time is below zero");
      if (ms < 0) at("negative-duration", `Ends ${-ms} ms before it starts`);
      else if (ms === 0) at("zero-duration", `Starts and ends at ${formatTime(start)}`);
      else {
        if (ms < o.minDuration) at("short-duration", `Shown for only ${ms} ms`);
        else {
          const cps = textLength(c.text) / (ms / 1000);
          if (cps > o.maxCps) at("too-fast", `${cps.toFixed(1)} characters per second (limit ${o.maxCps})`);
        }
      }
    }
    if (prev && start !== null && prev.start !== null) {
      if (start < prev.start) at("out-of-order", "Starts before the previous subtitle");
      else if (prev.end !== null && prev.end > start && prev.end > prev.start) at("overlap", `Starts ${prev.end - start} ms before subtitle ${i} ends`);
    }
    prev = c;

    if (c.text.includes("\ufffd")) at("broken-character", "Contains a broken character (\ufffd)");
    if (c.notes.includes("blank-line")) at("blank-line", "Blank line inside the text; many players cut the text there");
    const plain = tidy(stripTags(c.text));
    if (!plain) at("empty-text", "No text");
    else if (!vtt && hasTags(c.text)) at("tags", "Formatting tags in the text");
    if (plain && c.text.replace(/\ufffd/g, "") !== tidy(c.text)) at("spaces", "Extra spaces or invisible characters");
    const lines = plain.split("\n");
    const longest = Math.max(...lines.map((l) => textLength(vtt ? decodeEntities(l) : l)));
    if (longest > o.maxChars) at("long-line", `Line has ${longest} characters (limit ${o.maxChars})`);
    if (lines.length > o.maxLines) at("too-many-lines", `${lines.length} lines (limit ${o.maxLines})`);
  });
  for (const [a, b] of repeatedRuns(doc.cues, o.repeat)) {
    add("repeated-text", `Same text ${b - a + 1} times in a row (Whisper loop?)`, a + 1, doc.cues[a].line);
  }

  const count = (s) => issues.filter((x) => x.severity === s).length;
  return { ok: count("error") === 0, errors: count("error"), warnings: count("warning"), infos: count("info"), issues };
}
