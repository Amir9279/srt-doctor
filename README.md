# srt-doctor

Check and repair subtitle files from the command line. For `.srt` and `.vtt` files made by Whisper, CapCut, translation tools or automated video pipelines.

- **Zero dependencies.** Only Node.js 18.3 or newer. No Python, no FFmpeg.
- **Safe.** Your original file is never changed unless you ask with `--in-place`.
- **Made for pipelines.** `--json` output, clear exit codes, standard input and output.
- **Any language.** Handles Urdu, Arabic, Hindi, Chinese, Japanese and emoji.

```
npx srt-doctor check subs.srt
```
```
subs.srt  srt, 7 subtitles
  error   #2     Starts 500 ms before subtitle 1 ends overlap
  error   #3     Starts and ends at 00:00:06,000 zero-duration
  error   #4     Timing is not written as 00:00:00,000 --> 00:00:00,000 timestamp-format
  ...
  12 errors, 6 warnings
  Repair with: srt-doctor fix, srt-doctor wrap, srt-doctor merge
```

## Install

Run it without installing, with `npx srt-doctor`, or install it:

```
npm install -g srt-doctor
```

## Commands

| Command | What it does |
|---|---|
| `srt-doctor check subs.srt` | Reports problems. Changes nothing |
| `srt-doctor fix subs.srt -o clean.srt` | Repairs times, overlaps, numbering, tags, spaces and encoding |
| `srt-doctor split subs.srt --max-words 4` | Short captions for Shorts and Reels |
| `srt-doctor wrap subs.srt --max-chars 42` | Breaks long lines evenly, never inside a word |
| `srt-doctor merge subs.srt --min-duration 300` | Joins captions that flicker |
| `srt-doctor shift subs.srt --offset +1500ms` | Moves all times. `-2s` moves them earlier |
| `srt-doctor sync subs.srt --at 1:00=1:02 --at 30:00=30:45` | Repairs drift that grows over time |
| `srt-doctor convert subs.srt --to vtt` | SRT to WebVTT and back |

You can pass several files, a folder or `*.srt`. Without `-o`, the result is saved next to the input, for example as `subs.fixed.srt`. `srt-doctor --help` lists every option.

`split`, `wrap`, `merge`, `shift`, `sync` and `convert` repair broken times first when the file needs it.

## What it finds

| Level | Codes |
|---|---|
| Error | `overlap` `zero-duration` `negative-duration` `negative-time` `out-of-order` `bad-timestamp` `timestamp-format` `missing-arrow` `missing-index` `sequence` `empty-text` `blank-line` `junk` `encoding` `mojibake` `broken-character` `no-cues` |
| Warning | `long-line` `too-many-lines` `too-fast` `short-duration` `repeated-text` `tags` `spaces` `bom` `mixed-newlines` |
| Info | `crlf` |

The reading limits are 42 characters per line, 2 lines, 20 characters per second and at least 300 ms on screen. Change them with `--max-chars`, `--max-lines`, `--max-cps` and `--min-duration`.

### How `fix` decides

- **Overlap:** the earlier subtitle ends 1 ms before the next one starts (`--gap` changes this). If that would leave it under 100 ms, both texts are shown together, so no words are lost. If both have the same text, it is kept once.
- **Missing or impossible end time:** the end is estimated from the length of the text. Check these against the video.
- **Garbled letters** such as `donâ€™t` or `Ø³Ù„Ø§Ù…` are turned back into `don’t` and `سلام`.
- **Whisper loops**, the same text 3 or more times in a row, are removed only with `--dedupe`.
- **Output** is UTF-8 without BOM, with Linux line endings.

A character that is already lost (`�`) cannot be recovered. It is removed.

## Pipelines

Exit codes: `0` fine, `1` `check` found errors, `2` could not run.

**Google Colab or Kaggle**

```python
import json, subprocess

r = subprocess.run(["npx", "--yes", "srt-doctor", "check", "subs.srt", "--json"], capture_output=True, text=True)
if json.loads(r.stdout)["errors"] > 0:
    subprocess.run(["npx", "--yes", "srt-doctor", "fix", "subs.srt", "--in-place"], check=True)
```

**GitHub Actions**

```yaml
- run: npx --yes srt-doctor check subtitles/
```

**Shell**

```
cat subs.srt | npx srt-doctor fix - > clean.srt
```

In Windows PowerShell use `-o clean.srt` instead of `>`, which can change the encoding.

`check --json` prints:

```json
{
  "version": "1.0.0", "command": "check", "ok": false, "errors": 1, "warnings": 0,
  "files": [{
    "file": "subs.srt", "format": "srt", "encoding": "utf-8", "cues": 2,
    "ok": false, "errors": 1, "warnings": 0, "infos": 0,
    "issues": [{ "code": "overlap", "severity": "error", "message": "Starts 500 ms before subtitle 1 ends", "cue": 2, "line": 6, "fix": "fix" }]
  }]
}
```

## Use it in your code

```js
import fs from "node:fs";
import { parse, check, fix, split, toSrt } from "srt-doctor";

const doc = parse(fs.readFileSync("subs.srt"));
console.log(check(doc).errors);

const { doc: clean } = fix(doc);
fs.writeFileSync("shorts.srt", toSrt(split(clean.cues, { maxWords: 4 })));
```

Times are in milliseconds. TypeScript types are included.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). A small subtitle file that srt-doctor gets wrong is the most useful bug report.

## License

[MIT](LICENSE)
