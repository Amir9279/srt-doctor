# Contributing

You need Node.js 18.3 or newer. There is nothing to install.

```
node --test
```
```
node src/cli.js check examples/broken.srt
```

| File | Contents |
|---|---|
| `src/parse.js` | Tolerant SRT and WebVTT parser |
| `src/check.js` | The rules |
| `src/fix.js` | Repairs |
| `src/transform.js` | split, wrap, merge, shift, sync |
| `src/format.js` | SRT and WebVTT output |
| `src/cli.js` | The command line |

## Rules

- No runtime dependencies.
- `fix` must never lose words, and running it twice must give the same file. A test checks both with random broken files.
- One change per pull request, with a test.

## Ideas

- Output for `.ass` and for plain text
- Clean up the rolling duplicate lines in YouTube auto-captions (`.vtt`)
- Read Whisper's JSON output and use its word times in `split`
- Compare two subtitle files
- Limits for other platforms or languages (Chinese and Japanese need shorter lines)
- A small web page that runs the library in the browser

Please open an issue before a large change.
