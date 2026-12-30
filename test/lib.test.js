import assert from "node:assert/strict";
import test from "node:test";
import { check, fix, merge, parse, parseDuration, shift, split, sync, toSrt, toVtt, wrap } from "../src/index.js";

const srt = (...cues) => cues.map(([a, b, text], i) => `${i + 1}\n${a} --> ${b}\n${text}\n`).join("\n");
const codes = (text, o) => check(parse(text), o).issues.map((i) => i.code);
const cue = (start, end, text) => ({ index: 1, start, end, text, settings: "", line: 1, notes: [] });
const GOOD = srt(["00:00:01,000", "00:00:03,000", "Hello there"], ["00:00:03,000", "00:00:05,000", "Second line"]);

test("a good file has no issues and survives fix unchanged", () => {
  assert.deepEqual(codes(GOOD), []);
  const r = fix(parse(GOOD));
  assert.equal(toSrt(r.doc.cues), GOOD);
  assert.deepEqual(r.changes, {});
});

test("each problem is reported", () => {
  const one = (time, text = "Text here") => `1\n${time}\n${text}\n`;
  const T = "00:00:01,000 --> 00:00:03,000";
  assert.deepEqual(codes(one("00:00:03,000 --> 00:00:01,000")), ["negative-duration"]);
  assert.deepEqual(codes(one("00:00:03,000 --> 00:00:03,000")), ["zero-duration"]);
  assert.deepEqual(codes(one("00:00:01.000 --> 00:00:03.000")), ["timestamp-format"]);
  assert.deepEqual(codes(one("00:00:01,000 00:00:03,000")), ["missing-arrow"]);
  assert.deepEqual(codes(one("00:00:01,000 -->")), ["bad-timestamp"]);
  assert.deepEqual(codes(one("-00:00:01,000 --> 00:00:03,000")), ["negative-time"]);
  assert.deepEqual(codes(one(T, "")), ["empty-text"]);
  assert.deepEqual(codes(one(T, "a\n\nb")), ["blank-line"]);
  assert.deepEqual(codes(one(T, "<b>a</b>")), ["tags"]);
  assert.deepEqual(codes(one(T, "a  b")), ["spaces"]);
  assert.deepEqual(codes(one(T, "a\nb\nc")), ["too-many-lines"]);
  assert.deepEqual(codes(one(T, "x".repeat(41)), { maxChars: 40 }), ["too-fast", "long-line"]);
  assert.deepEqual(codes(`${T}\nText\n`), ["missing-index"]);
  assert.deepEqual(codes("hello"), ["no-cues"]);
  assert.deepEqual(codes(GOOD.replace(/\n/g, "\r\n")), ["crlf"]);
});

test("one gap in the numbers is one error", () => {
  assert.deepEqual(codes(GOOD.replace(/^2$/m, "5") + "\n6\n00:00:05,000 --> 00:00:07,000\nThird\n"), ["sequence"]);
});

test("a number as subtitle text is not taken for a sequence number", () => {
  const doc = parse(srt(["00:00:01,000", "00:00:02,000", "2"], ["00:00:02,000", "00:00:03,000", "1984"]));
  assert.deepEqual(doc.cues.map((c) => c.text), ["2", "1984"]);
});

test("double-spaced files and missing blank lines", () => {
  const double = parse(GOOD.replace(/\n/g, "\n\n"));
  assert.deepEqual(double.cues.map((c) => [c.index, c.text]), [[1, "Hello there"], [2, "Second line"]]);
  const tight = parse(GOOD.replace(/\n\n/g, "\n"));
  assert.deepEqual(tight.cues.map((c) => [c.index, c.text]), [[1, "Hello there"], [2, "Second line"]]);
});

test("an arrow inside a sentence stays text", () => {
  assert.deepEqual(parse("1\n00:00:01,000 --> 00:00:02,000\nLondon --> Paris\n").cues.map((c) => c.text), ["London --> Paris"]);
});

test("encodings", () => {
  assert.equal(parse(Buffer.from("\ufeff" + GOOD)).bom, true);
  assert.equal(parse(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(GOOD, "utf16le")])).cues.length, 2);
  const latin = Buffer.from(GOOD.replace("Hello", "Olé"), "latin1");
  assert.equal(parse(latin).cues[0].text, "Olé there");
  assert.deepEqual(codes(latin), ["encoding"]);
  const urdu = Buffer.concat([Buffer.from("1\n00:00:01,000 --> 00:00:02,000\n"), Buffer.from([0xd3, 0xe1, 0xc7, 0xe3])]);
  assert.equal(parse(urdu, { encoding: "windows-1256" }).cues[0].text, "سلام");
});

test("garbled UTF-8 is repaired, real accents are not touched", () => {
  const garble = (s) => new TextDecoder("windows-1252").decode(Buffer.from(s));
  const at = (s) => parse(`1\n00:00:01,000 --> 00:00:02,000\n${s}\n`);
  for (const s of ["don’t", "سلام دوستو", "नमस्ते", "café 🎬"]) assert.equal(at(garble(s)).cues[0].text, s);
  for (const s of ["«LIBERTÉ» déjà vu", "“quoted” – naïve", "سلام"]) {
    assert.equal(at(s).cues[0].text, s);
    assert.equal(at(s).mojibake, false);
  }
});

test("fix: overlap, order, same start, joiners", () => {
  const run = (...c) => fix(parse(srt(...c)), { gap: 10 }).doc.cues.map((x) => [x.start, x.end, x.text]);
  assert.deepEqual(run(["00:00:01,000", "00:00:04,000", "a"], ["00:00:03,000", "00:00:05,000", "b"]), [[1000, 2990, "a"], [3000, 5000, "b"]]);
  assert.deepEqual(run(["00:00:03,000", "00:00:05,000", "b"], ["00:00:01,000", "00:00:02,000", "a"]), [[1000, 2000, "a"], [3000, 5000, "b"]]);
  assert.deepEqual(run(["00:00:01,000", "00:00:02,000", "a"], ["00:00:01,000", "00:00:03,000", "b"]), [[1000, 3000, "a b"]]);
  assert.deepEqual(run(["00:00:01,000", "00:00:02,000", "Hi."], ["00:00:01,000", "00:00:03,000", "Hello."]), [[1000, 3000, "Hi.\nHello."]]);
  assert.deepEqual(run(["00:00:01,000", "00:00:02,000", "می\u200cخواهم  <i>x</i> &amp; <3"]), [[1000, 2000, "می\u200cخواهم x & <3"]]);
});

test("fix --dedupe removes only long repeats", () => {
  const rep = (n) => srt(...Array.from({ length: n }, (_, i) => [`00:00:0${i},000`, `00:00:0${i},900`, "Thank you."]));
  assert.equal(fix(parse(rep(5)), { dedupe: true }).doc.cues.length, 1);
  assert.equal(fix(parse(rep(2)), { dedupe: true }).doc.cues.length, 2);
  assert.equal(fix(parse(rep(5))).doc.cues.length, 5);
});

test("split: word limit, sentence ends, exact time", () => {
  const out = split([cue(1000, 5000, "one two three four five. six seven")], { maxWords: 4 });
  assert.deepEqual(out.map((c) => c.text), ["one two three", "four five.", "six seven"]);
  assert.equal(out[0].start, 1000);
  assert.equal(out.at(-1).end, 5000);
  out.slice(1).forEach((c, i) => assert.equal(c.start, out[i].end));
  assert.ok(split([cue(0, 4000, "今日はとても良い天気ですね皆さん")], { maxWords: 2 }).length > 1);
  assert.throws(() => split([], { maxWords: 0 }), RangeError);
});

test("wrap: balanced, no cut words, extra cues when needed", () => {
  const text = "This is a rather long subtitle that has to be broken into lines";
  const [w] = wrap([cue(0, 3000, text)]);
  assert.equal(w.text.split("\n").length, 2);
  assert.equal(w.text.replace("\n", " "), text);
  const many = wrap([cue(0, 6000, `${text} ${text} ${text}`)]);
  assert.ok(many.length > 1 && many.every((c) => c.text.split("\n").every((l) => l.length <= 42)));
  assert.equal(many.map((c) => c.text).join(" ").replace(/\n/g, " "), `${text} ${text} ${text}`);
  assert.equal(wrap([cue(0, 1000, "x".repeat(60))])[0].text, "x".repeat(60));
});

test("merge joins flicker to the nearest neighbour only", () => {
  const out = merge([cue(0, 1000, "a"), cue(1000, 1200, "b"), cue(5000, 5100, "c")]);
  assert.deepEqual(out.map((c) => [c.start, c.end, c.text]), [[0, 1200, "a b"], [5000, 5100, "c"]]);
});

test("shift and sync", () => {
  const c = [cue(1000, 2000, "a"), cue(5000, 6000, "b")];
  assert.deepEqual(shift(c, { offset: 1500 }).map((x) => x.start), [2500, 6500]);
  assert.deepEqual(shift(c, { offset: -1500 }).map((x) => [x.start, x.end]), [[0, 500], [3500, 4500]]);
  assert.deepEqual(shift(c, { offset: -3000 }).map((x) => x.text), ["b"]);
  assert.deepEqual(shift(c, { offset: 100, from: 4000 }).map((x) => x.start), [1000, 5100]);
  assert.deepEqual(sync(c, [[0, 0], [1000, 1100]]).map((x) => x.start), [1100, 5500]);
  assert.throws(() => sync(c, [[1000, 0], [1000, 5]]), RangeError);
});

test("durations", () => {
  for (const [s, ms] of [["+1500ms", 1500], ["-2s", -2000], ["1.5s", 1500], ["250", 250], ["2m", 120000], ["-00:00:01,500", -1500], ["00:01:00", 60000]]) assert.equal(parseDuration(s), ms, s);
  assert.throws(() => parseDuration("soon"), RangeError);
});

test("WebVTT both ways", () => {
  const vtt = "WEBVTT\n\nNOTE a comment\nmore\n\nintro\n00:01.000 --> 00:03.000 align:start\n<v Ali>Tom &amp; <i>Jerry</i>\n\nNOTE x\n\n00:03.000 --> 00:04.000\nBye\n";
  const doc = parse(vtt);
  assert.deepEqual(check(doc).issues, []);
  assert.equal(toSrt(doc.cues, { from: "vtt" }), srt(["00:00:01,000", "00:00:03,000", "Tom & <i>Jerry</i>"], ["00:00:03,000", "00:00:04,000", "Bye"]));
  assert.equal(toVtt([cue(0, 1000, "a < b & <i>c</i>")]), "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\na &lt; b &amp; <i>c</i>\n");
});

test("fuzz: fix always leaves zero errors, keeps every word and is stable", () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const pick = (a) => a[rnd(a.length)];
  const t = () => pick([`00:00:${10 + rnd(40)},${100 + rnd(900)}`, `0:${rnd(3)}:${rnd(60)}.${rnd(1000)}`, `00: 00: ${10 + rnd(9)}, 000`, "00:00:05,000", "-00:00:02,000", "xx"]);
  for (let n = 0; n < 3000; n++) {
    let s = pick(["", "\ufeff", "junk\n\n"]);
    const wanted = [];
    for (let i = 0; i < 1 + rnd(8); i++) {
      const w = `word${i}`;
      const line = `${t()}${pick([" --> ", " -> ", "-->", " --> "])}${t()}`;
      const nl = pick(["\n", "\r\n"]);
      if (!/xx/.test(line)) wanted.push(w);
      s += `${pick([`${i + 1}`, "7", ""])}${nl}${line}${nl}${pick(["", "<i>", " "])}${w}${pick(["", nl + nl + "more", "\u200b"])}${nl}${pick([nl, "", nl + nl])}`;
    }
    const { doc } = fix(parse(s));
    const out = toSrt(doc.cues);
    const again = parse(out);
    assert.equal(check(again).errors, 0, `${JSON.stringify(s)}\n${out}\n${JSON.stringify(check(again).issues)}`);
    for (const w of wanted) assert.ok(out.includes(w), `${w} lost: ${JSON.stringify(s)}`);
    assert.equal(toSrt(fix(again).doc.cues), out);
  }
});
