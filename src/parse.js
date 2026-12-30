import { decode, repairMojibake } from "./text.js";
import { formatTime, LOOKS_LIKE_TIMING, parseTime, parseTimingLine } from "./time.js";

const isNumber = (l) => l !== undefined && /^\s*\d+\s*$/.test(l);
const isBlank = (l) => l !== undefined && l.trim() === "";

function newlineStyle(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(?<!\r)\n/g) || []).length;
  const cr = (text.match(/\r(?!\n)/g) || []).length;
  if ([crlf, lf, cr].filter(Boolean).length > 1) return "mixed";
  return crlf ? "crlf" : cr ? "cr" : "lf";
}

/** Reads one half of a broken timing line ("00:00:01,000 -->"). */
function halfTiming(line) {
  const [a, b] = line.split(/--(?:>|&gt;)/);
  return { start: parseTime(a), end: parseTime(b ?? "") };
}

/**
 * Tolerant SRT / WebVTT parser. It never throws on broken subtitles: what it had to guess is
 * recorded in `notes`, on the document or on the cue.
 * Cue: { index, start, end, text, settings, line, notes }. start / end are ms, or null if unreadable.
 */
export function parse(input, { encoding } = {}) {
  const d = decode(input, encoding);
  const repaired = repairMojibake(d.text);
  const doc = {
    format: /^\s*WEBVTT(?:\s|$)/.test(d.text) ? "vtt" : "srt",
    encoding: d.encoding,
    bom: d.bom,
    validEncoding: d.valid,
    newline: newlineStyle(d.text),
    mojibake: repaired !== d.text,
    notes: [],
    cues: [],
  };
  const vtt = doc.format === "vtt";
  const lines = repaired.split(/\r\n|\r|\n/);

  // 1. find the timing lines and the line where each cue's header begins
  const heads = [];
  let lastNumber = 0;
  let inNote = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (vtt) {
      if (isBlank(line)) inNote = false;
      else if ((i === 0 || isBlank(lines[i - 1])) && /^(NOTE|STYLE|REGION)(\s|$)/.test(line)) inNote = true;
      if (inNote) continue;
    }
    let t = parseTimingLine(line);
    const broken = !t && LOOKS_LIKE_TIMING.test(line);
    if (broken) {
      t = halfTiming(line);
      // an arrow inside a sentence is text, not a timing line
      if (t.start === null && t.end === null && !isNumber(lines[i - 1])) continue;
    }
    if (!t) continue;

    const floor = heads.length ? heads[heads.length - 1].at + 1 : 0;
    let from = i;
    let index = null;
    if (i - 1 >= floor && isNumber(lines[i - 1])) {
      from = i - 1;
      index = Number(lines[from]);
    } else if (vtt && i - 1 >= floor && !isBlank(lines[i - 1]) && (i - 2 < 0 || isBlank(lines[i - 2]))) {
      from = i - 1; // named cue
    } else if (i - 1 >= floor && isBlank(lines[i - 1])) {
      // double-spaced file: the number is above one or more blank lines
      let j = i - 1;
      while (j >= floor && isBlank(lines[j])) j--;
      const onlyText = lines.slice(floor, Math.max(floor, j)).every(isBlank) && heads.length > 0;
      if (j >= floor && isNumber(lines[j]) && Number(lines[j]) === lastNumber + 1 && !onlyText) {
        from = j;
        index = Number(lines[j]);
      }
    }
    lastNumber = index ?? lastNumber + 1;
    heads.push({ at: i, from, index, t, broken });
  }

  // 2. everything between two headers is the text of the first one
  const firstHead = heads.length ? heads[0].from : lines.length;
  if (!vtt && lines.slice(0, firstHead).some((l) => l.trim())) doc.notes.push({ code: "junk", line: 1 });
  heads.forEach((h, n) => {
    const stop = n + 1 < heads.length ? heads[n + 1].from : lines.length;
    let body = lines.slice(h.at + 1, stop);
    if (vtt) {
      const note = body.findIndex((l, i) => /^(NOTE|STYLE|REGION)(\s|$)/.test(l) && i > 0 && isBlank(body[i - 1]));
      if (note >= 0) body = body.slice(0, note);
    }
    while (body.length && isBlank(body[body.length - 1])) body.pop();
    const notes = [];
    if (h.broken) notes.push("bad-timestamp");
    else if (!h.t.arrow) notes.push("missing-arrow");
    else if (!vtt && !cleanTiming(lines[h.at], h.t)) notes.push("timestamp-format");
    if (!vtt && h.index === null) notes.push("missing-index");
    if (body.some(isBlank)) notes.push("blank-line");
    doc.cues.push({
      index: h.index,
      start: h.t.start,
      end: h.t.end,
      text: body.filter((l) => !isBlank(l)).join("\n"),
      settings: h.t.settings || "",
      line: h.at + 1,
      notes,
    });
  });
  return doc;
}

function cleanTiming(line, t) {
  if (t.start < 0 || t.end < 0) return true; // reported as negative-time
  return line.trimEnd().startsWith(`${formatTime(t.start)} --> ${formatTime(t.end)}`);
}
