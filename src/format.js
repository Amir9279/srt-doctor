import { decodeEntities, stripTags } from "./text.js";
import { formatTime } from "./time.js";

const VTT_TAG = /^<\/?(?:i|b|u|c|v|ruby|rt|lang)(?:[\s.][^<>]*)?>|^<\d{2,}(?::\d{2}){1,2}\.\d{3}>/;

function vttText(text) {
  return stripFont(text)
    .replace(/&(?!(?:amp|lt|gt|nbsp|lrm|rlm);)/g, "&amp;")
    .replace(/</g, (m, at, all) => (VTT_TAG.test(all.slice(at)) ? m : "&lt;"))
    .replace(/-->/g, "--&gt;");
}
const stripFont = (s) => s.replace(/<\/?font[^<>]*>|\{\\[^{}]*\}/gi, "");
// SRT players know i, b, u and font; WebVTT-only tags would be shown as text
const srtText = (s) => decodeEntities(s.replace(/<(?!\/?[ibu]>|\/?font[\s>])[^<>]*>/gi, (t) => stripTags(t)));

/** Cues -> SRT text (LF, numbered from 1). `from: "vtt"` also converts WebVTT markup. */
export function toSrt(cues, { from = "srt" } = {}) {
  return cues
    .map((c, i) => `${i + 1}\n${formatTime(c.start)} --> ${formatTime(c.end)}\n${from === "vtt" ? srtText(c.text) : c.text}\n`)
    .join("\n");
}

/** Cues -> WebVTT text. */
export function toVtt(cues, { from = "srt" } = {}) {
  return (
    "WEBVTT\n\n" +
    cues
      .map((c) => {
        const settings = from === "vtt" && c.settings ? " " + c.settings : "";
        return `${formatTime(c.start, ".")} --> ${formatTime(c.end, ".")}${settings}\n${from === "vtt" ? c.text : vttText(c.text)}\n`;
      })
      .join("\n")
  );
}

export const stringify = (cues, format = "srt", options) => (format === "vtt" ? toVtt : toSrt)(cues, options);
