#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { check, fix, merge, parse, parseDuration, shift, split, stringify, sync, wrap } from "./index.js";
import { needsFix } from "./fix.js";

const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const HELP = `srt-doctor ${version} - check and repair subtitle files (.srt, .vtt)

  srt-doctor check   <files>                    report problems, change nothing
  srt-doctor fix     <files>                    repair everything that is safe to repair
  srt-doctor split   <files> --max-words 4      short captions for Shorts and Reels
  srt-doctor wrap    <files> --max-chars 42     break long lines, never inside a word
  srt-doctor merge   <files> --min-duration 300 join captions that flicker
  srt-doctor shift   <files> --offset +1500ms   move all times (-2s = earlier)
  srt-doctor sync    <file>  --at OLD=NEW --at OLD=NEW   repair growing drift
  srt-doctor convert <files> --to vtt           SRT <-> WebVTT

<files>: files, folders, *.srt, or - for standard input

Output (every command except check)
  -o, --output FILE     where to save. Default: name.fixed.srt, name.split.srt ...
                        "-" prints it. A .vtt name saves WebVTT
      --in-place        overwrite the input file
      --dry-run         do the work but save nothing

Options
      --json            machine-readable result
      --encoding NAME   encoding of a file that is not UTF-8 (windows-1256, ...)
  check     --max-chars 42  --max-lines 2  --max-cps 20  --min-duration 300ms
            --strict        warnings also fail
  fix       --gap 1ms       space left between overlapping subtitles
            --keep-tags     keep <i>, <b>, <font>
            --dedupe        remove text repeated 3+ times in a row (Whisper loops)
  wrap      --max-lines 2
  merge     --max-gap 250ms
  shift     --from TIME     only subtitles that start at or after TIME

Exit code: 0 = fine, 1 = check found errors, 2 = could not run`;

const S = { type: "string" };
const B = { type: "boolean" };
const COMMON = { json: B, encoding: S, help: { ...B, short: "h" } };
const OUTPUT = { output: { ...S, short: "o" }, "in-place": B, "dry-run": B };
const COMMANDS = {
  check: { "max-chars": S, "max-lines": S, "max-cps": S, "min-duration": S, strict: B },
  fix: { ...OUTPUT, gap: S, "keep-tags": B, dedupe: B },
  split: { ...OUTPUT, "max-words": S },
  wrap: { ...OUTPUT, "max-chars": S, "max-lines": S },
  merge: { ...OUTPUT, "min-duration": S, "max-gap": S },
  shift: { ...OUTPUT, offset: S, from: S },
  sync: { ...OUTPUT, at: { ...S, multiple: true } },
  convert: { ...OUTPUT, to: S },
};
const SUFFIX = { fix: "fixed", split: "split", wrap: "wrapped", merge: "merged", shift: "shifted", sync: "synced" };

class UsageError extends Error {}

// ---------------------------------------------------------------- options

function number(o, name, fallback) {
  if (o[name] === undefined) return fallback;
  const n = Number(o[name]);
  if (!(n > 0) || (name !== "max-cps" && !Number.isInteger(n))) throw new UsageError(`--${name} needs a number above 0`);
  return n;
}

function duration(o, name, fallback, signed = false) {
  if (o[name] === undefined) return fallback;
  const ms = parseDuration(o[name]);
  if (ms < 0 && !signed) throw new UsageError(`--${name} cannot be negative`);
  return ms;
}

function points(o) {
  const at = o.at || [];
  if (at.length !== 2) throw new UsageError("sync needs --at twice: --at 00:01:00=00:01:02 --at 00:30:00=00:30:45");
  return at.map((p) => {
    const parts = p.split("=");
    if (parts.length !== 2) throw new UsageError(`--at must look like OLD=NEW: "${p}"`);
    return parts.map(parseDuration);
  });
}

/** Returns doc -> { doc, changes }. Reading the options here makes a bad one fail before any file is saved. */
function worker(cmd, o) {
  if (cmd === "fix") {
    const options = { gap: duration(o, "gap", 1), keepTags: o["keep-tags"], dedupe: o.dedupe };
    return (doc) => fix(doc, options);
  }
  let change;
  if (cmd === "split") {
    const maxWords = number(o, "max-words", 4);
    change = (c) => split(c, { maxWords });
  } else if (cmd === "wrap") {
    const options = { maxChars: number(o, "max-chars", 42), maxLines: number(o, "max-lines", 2) };
    change = (c) => wrap(c, options);
  } else if (cmd === "merge") {
    const options = { minDuration: duration(o, "min-duration", 300), maxGap: duration(o, "max-gap", 250) };
    change = (c) => merge(c, options);
  } else if (cmd === "shift") {
    if (o.offset === undefined) throw new UsageError("shift needs --offset, for example --offset +1500ms or --offset -2s");
    const options = { offset: duration(o, "offset", 0, true), from: duration(o, "from", 0) };
    change = (c) => shift(c, options);
  } else if (cmd === "sync") {
    const p = points(o);
    change = (c) => sync(c, p);
  } else {
    change = (c) => c;
  }
  return (doc) => {
    // these commands calculate with the times, so broken times are repaired first
    const first = needsFix(doc) ? fix(doc, { keepTags: true }) : { doc, changes: {} };
    return { doc: { ...first.doc, cues: change(first.doc.cues) }, changes: first.changes };
  };
}

// ---------------------------------------------------------------- files

const SUBTITLE = /\.(srt|vtt)$/i;

function expand(args) {
  const files = [];
  for (const a of args) {
    if (a === "-") files.push(a);
    else if (fs.existsSync(a)) {
      if (!fs.statSync(a).isDirectory()) files.push(a);
      else {
        const found = fs.readdirSync(a).filter((f) => SUBTITLE.test(f)).sort();
        if (!found.length) throw new UsageError(`No .srt or .vtt files in ${a}`);
        files.push(...found.map((f) => path.join(a, f)));
      }
    } else if (/[*?]/.test(path.basename(a))) {
      // PowerShell and cmd do not expand *.srt
      const dir = path.dirname(a);
      const re = new RegExp("^" + path.basename(a).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
      const found = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => re.test(f) && fs.statSync(path.join(dir, f)).isFile()).sort() : [];
      if (!found.length) throw new UsageError(`No files match ${a}`);
      files.push(...found.map((f) => path.join(dir, f)));
    } else throw new UsageError(`File not found: ${a}`);
  }
  if (!files.length) throw new UsageError("Which file? Example: srt-doctor check subs.srt");
  if (files.filter((f) => f === "-").length > 1) throw new UsageError("Standard input can be used only once");
  return [...new Set(files)];
}

const formatOf = (file) => (/\.vtt$/i.test(file) ? "vtt" : /\.srt$/i.test(file) ? "srt" : null);

function target(cmd, file, o, doc) {
  if (o.output) return { file: o.output, format: formatOf(o.output) || o.to || (cmd === "convert" ? other(doc) : doc.format) };
  const format = cmd === "convert" ? o.to || other(doc) : doc.format;
  if (file === "-") return { file: "-", format };
  if (o["in-place"]) return { file, format };
  const { dir, name } = path.parse(file);
  return { file: path.join(dir, `${name}${cmd === "convert" ? "" : "." + SUFFIX[cmd]}.${format}`), format };
}
const other = (doc) => (doc.format === "srt" ? "vtt" : "srt");

function save(file, text) {
  // a crash while saving must not destroy the original
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

// ---------------------------------------------------------------- printing

const color = (stream) => {
  const on = stream.isTTY && !process.env.NO_COLOR;
  return (code, s) => (on ? `\u001b[${code}m${s}\u001b[0m` : s);
};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const LABEL = {
  tagsRemoved: "tags removed",
  textCleaned: "texts cleaned",
  emptyRemoved: "empty subtitles removed",
  repeatsRemoved: "repeats removed",
  duplicatesRemoved: "duplicates removed",
  timesRepaired: "times repaired",
  reordered: "put in order",
  overlapsFixed: "overlaps fixed",
  overlapsMerged: "overlaps joined",
  renumbered: "renumbered",
  encodingFixed: "encoding fixed",
  lettersRepaired: "garbled letters repaired",
  newlinesFixed: "line endings fixed",
  timingLinesRewritten: "timing lines rewritten",
  junkRemoved: "text before the first subtitle removed",
};

function printCheck(file, doc, r) {
  const c = color(process.stdout);
  const tone = { error: 31, warning: 33, info: 36 };
  console.log(c(1, file) + c(90, `  ${doc.format}, ${plural(doc.cues.length, "subtitle")}`));
  const shown = {};
  for (const i of r.issues) {
    shown[i.code] = (shown[i.code] || 0) + 1;
    if (shown[i.code] > 5) continue;
    const where = i.cue ? `#${i.cue}` : "file";
    console.log(`  ${c(tone[i.severity], i.severity.padEnd(8))}${where.padEnd(7)}${i.message} ${c(90, i.code)}`);
  }
  for (const [code, n] of Object.entries(shown)) if (n > 5) console.log(c(90, `  ... and ${n - 5} more ${code} (--json lists all)`));
  console.log(r.errors || r.warnings ? `  ${c(r.errors ? 31 : 33, `${plural(r.errors, "error")}, ${plural(r.warnings, "warning")}`)}` : `  ${c(32, "No problems")}`);
  const fixes = [...new Set(r.issues.filter((i) => i.severity !== "info" && i.fix).map((i) => i.fix))];
  if (fixes.length) console.log(c(90, `  Repair with: ${fixes.map((f) => `srt-doctor ${f}`).join(", ")}`));
}

// ---------------------------------------------------------------- main

function run(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || ["-h", "--help", "help"].includes(cmd)) return console.log(HELP);
  if (["-v", "--version"].includes(cmd)) return console.log(version);
  if (!Object.hasOwn(COMMANDS, cmd)) throw new UsageError(`Unknown command "${cmd}". See: srt-doctor --help`);

  // parseArgs refuses "--offset -2s" because the value starts with "-"
  const args = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--offset" && i + 1 < rest.length) args.push(`--offset=${rest[++i]}`);
    else args.push(rest[i]);
  }
  let parsed;
  try {
    parsed = parseArgs({ args, options: { ...COMMON, ...COMMANDS[cmd] }, allowPositionals: true });
  } catch (e) {
    throw new UsageError(e.message.split(". ")[0]);
  }
  const { values: o, positionals } = parsed;
  if (o.help) return console.log(HELP);
  if (o.to && !["srt", "vtt"].includes(o.to)) throw new UsageError("--to must be srt or vtt");
  if (o.encoding) {
    try {
      new TextDecoder(o.encoding);
    } catch {
      throw new UsageError(`Unknown encoding: ${o.encoding}`);
    }
  }
  if (o.output && o["in-place"]) throw new UsageError("Use --output or --in-place, not both");
  if (cmd === "convert" && o["in-place"]) throw new UsageError("convert writes a new file; use --output to choose its name");
  const files = expand(positionals);
  if (o.output && files.length > 1) throw new UsageError("--output works with one input file");
  if (o.json && o.output === "-") throw new UsageError("--json and --output - both print to standard output");
  if (o.json && cmd !== "check" && files.includes("-") && !o.output && !o["dry-run"]) throw new UsageError("With --json and standard input, choose a file with --output");
  if (o["in-place"] && files.includes("-")) throw new UsageError("Standard input cannot be changed in place");

  const limits = cmd === "check" && {
    maxChars: number(o, "max-chars", 42),
    maxLines: number(o, "max-lines", 2),
    maxCps: number(o, "max-cps", 20),
    minDuration: duration(o, "min-duration", 300),
  };
  const work = cmd !== "check" && worker(cmd, o);
  const report = [];
  for (const file of files) {
    const doc = parse(fs.readFileSync(file === "-" ? 0 : file), { encoding: o.encoding });
    if (cmd === "check") {
      const r = check(doc, limits);
      report.push({ file, format: doc.format, encoding: doc.encoding, cues: doc.cues.length, ...r });
      if (!o.json) printCheck(file, doc, r);
      continue;
    }
    if (!doc.cues.length) throw new Error(`No subtitles found in ${file}`);
    const result = work(doc);
    const to = target(cmd, file, o, doc);
    const text = stringify(result.doc.cues, to.format, { from: doc.format });
    if (!o["dry-run"]) {
      if (to.file === "-") process.stdout.write(text);
      else save(to.file, text);
    }
    const left = check(parse(text));
    const entry = {
      file,
      output: o["dry-run"] ? null : to.file,
      cuesBefore: doc.cues.length,
      cuesAfter: result.doc.cues.length,
      changes: result.changes,
      errors: left.errors,
      warnings: left.warnings,
    };
    report.push(entry);
    if (!o.json) {
      const c = color(process.stderr);
      const list = Object.entries(entry.changes).map(([k, n]) => `${n} ${LABEL[k]}`);
      console.error(`${c(32, "OK")} ${file} -> ${entry.output ?? "(dry run, nothing saved)"}  ${entry.cuesBefore} -> ${plural(entry.cuesAfter, "subtitle")}`);
      if (list.length) console.error(c(90, `   ${list.join(", ")}`));
      if (left.errors || left.warnings) console.error(c(90, `   Left: ${plural(left.errors, "error")}, ${plural(left.warnings, "warning")} (srt-doctor check shows them)`));
    }
  }
  const errors = report.reduce((n, r) => n + r.errors, 0);
  const warnings = report.reduce((n, r) => n + r.warnings, 0);
  const ok = errors === 0 && !(o.strict && warnings);
  if (o.json) console.log(JSON.stringify({ version, command: cmd, ok, errors, warnings, files: report }, null, 2));
  if (cmd === "check" && !ok) process.exitCode = 1;
}

process.stdout.on("error", (e) => {
  if (e.code !== "EPIPE") throw e; // "| head" closed the pipe
});
try {
  run(process.argv.slice(2));
} catch (e) {
  console.error(`srt-doctor: ${e.message}`);
  process.exitCode = 2;
}
