const pad = (n, w = 2) => String(n).padStart(w, "0");

/** Milliseconds -> "00:00:01,500" (or "00:00:01.500" for WebVTT). */
export function formatTime(ms, separator = ",") {
  const t = Math.max(0, Math.round(ms));
  return `${pad(Math.floor(t / 3600000))}:${pad(Math.floor(t / 60000) % 60)}:${pad(Math.floor(t / 1000) % 60)}${separator}${pad(t % 1000, 3)}`;
}

// Tolerant on purpose: "0:0:1.5", "00: 00: 01, 500" (machine translation) and "00:00:01:500" all occur.
const T = String.raw`(-?)\s*(?:(\d{1,3})\s*:\s*)?(\d{1,2})\s*:\s*(\d{1,2})(?:\s*[,.:;]\s*(\d{1,3}))?`;
const ONE = new RegExp(`^\\s*${T}\\s*$`);
const ARROW = String.raw`\s*(?:-+\s*(?:>|&gt;)|[–—−=]+\s*>|→)\s*`;
const LINE = new RegExp(`^\\s*${T}(?:(${ARROW})|\\s+)${T}(?:\\s+(\\S.*))?$`);
export const LOOKS_LIKE_TIMING = /-->|--&gt;/;

function toMs(sign, h, m, s, frac) {
  const ms = Number(h || 0) * 3600000 + Number(m) * 60000 + Number(s) * 1000 + Number((frac || "0").padEnd(3, "0"));
  return sign ? -ms : ms;
}

/** "00:01:02,500" -> 62500, or null. */
export function parseTime(text) {
  const m = ONE.exec(text);
  return m ? toMs(...m.slice(1, 6)) : null;
}

/** A timing line -> { start, end, arrow, settings }, or null if it is not one. */
export function parseTimingLine(line) {
  const m = LINE.exec(line);
  if (!m) return null;
  // without an arrow, anything after the times means it is ordinary text
  if (m[6] === undefined && m[12]) return null;
  return { start: toMs(...m.slice(1, 6)), end: toMs(...m.slice(7, 12)), arrow: m[6] !== undefined, settings: m[12] || "" };
}

/** "+1500ms", "-2s", "1.5s", "2m", "1500" (ms) or "-00:00:01,500" -> milliseconds. */
export function parseDuration(value) {
  const s = String(value).trim();
  const m = /^([+-]?)(\d+(?:\.\d+)?)\s*(ms|s|m)?$/i.exec(s);
  if (m) {
    const unit = { ms: 1, s: 1000, m: 60000 }[(m[3] || "ms").toLowerCase()];
    return Math.round(Number(m[2]) * unit) * (m[1] === "-" ? -1 : 1);
  }
  const t = parseTime(s.replace(/^\+/, ""));
  if (t === null) throw new RangeError(`Not a time or duration: "${value}" (try 1500ms, -2s or 00:00:01,500)`);
  return t;
}
