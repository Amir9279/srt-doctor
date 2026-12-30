import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const BROKEN = fs.readFileSync(new URL("../examples/broken.srt", import.meta.url));
const run = (cwd, args, input) => spawnSync(process.execPath, [CLI, ...args], { cwd, input, encoding: "utf8" });

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "srt-doctor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "a.srt"), BROKEN);
  return dir;
}

test("check --json, then fix, then check again", (t) => {
  const dir = temp(t);
  const bad = run(dir, ["check", "a.srt", "--json"]);
  assert.equal(bad.status, 1);
  const r = JSON.parse(bad.stdout);
  assert.ok(!r.ok && r.errors > 0 && r.files[0].issues[0].code);
  assert.equal(run(dir, ["fix", "a.srt", "-o", "clean.srt"]).status, 0);
  assert.deepEqual(fs.readFileSync(path.join(dir, "a.srt")), BROKEN);
  const good = run(dir, ["check", "clean.srt", "--json"]);
  assert.equal(good.status, 0);
  assert.equal(JSON.parse(good.stdout).errors, 0);
  assert.equal(run(dir, ["check", "clean.srt", "--strict"]).status, 1);
});

test("default names, wildcards, folders, dry run, in place", (t) => {
  const dir = temp(t);
  assert.equal(run(dir, ["fix", "a.srt", "--dry-run"]).status, 0);
  assert.deepEqual(fs.readdirSync(dir), ["a.srt"]);
  run(dir, ["fix", "*.srt"]);
  run(dir, ["convert", "a.fixed.srt"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["a.fixed.srt", "a.fixed.vtt", "a.srt"]);
  assert.equal(JSON.parse(run(dir, ["check", ".", "--json"]).stdout).files.length, 3);
  run(dir, ["fix", "a.srt", "--in-place"]);
  assert.equal(run(dir, ["check", "a.srt"]).status, 0);
});

test("standard input and a negative offset", (t) => {
  const r = run(temp(t), ["shift", "-", "--offset", "-500ms"], "1\n00:00:02,000 --> 00:00:03,000\nHi\n");
  assert.equal(r.stdout, "1\n00:00:01,500 --> 00:00:02,500\nHi\n");
});

test("bad usage exits with 2 and saves nothing", (t) => {
  const dir = temp(t);
  for (const args of [["nope"], ["check"], ["check", "missing.srt"], ["shift", "a.srt"], ["shift", "a.srt", "--offset", "soon"], ["split", "a.srt", "--max-words", "0"], ["fix", "a.srt", "--what"], ["fix", "a.srt", "-o", "x.srt", "--in-place"], ["sync", "a.srt", "--at", "1s=2s"], ["convert", "a.srt", "--to", "txt"]]) {
    const r = run(dir, args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /^srt-doctor: /);
  }
  assert.deepEqual(fs.readdirSync(dir), ["a.srt"]);
});
