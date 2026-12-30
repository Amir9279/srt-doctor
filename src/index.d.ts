export interface Cue {
  index: number | null;
  /** Milliseconds. `null` only in a parsed file whose timing line could not be read. */
  start: number | null;
  end: number | null;
  text: string;
  /** WebVTT cue settings, or extra text after the times. */
  settings: string;
  /** Line number of the timing line in the source file. */
  line: number;
  notes: string[];
}
export interface SubtitleDocument {
  format: "srt" | "vtt";
  encoding: string;
  bom: boolean;
  validEncoding: boolean;
  newline: "lf" | "crlf" | "cr" | "mixed";
  mojibake: boolean;
  notes: { code: string; line: number }[];
  cues: Cue[];
}
export type Severity = "error" | "warning" | "info";
export interface Issue {
  code: string;
  severity: Severity;
  message: string;
  cue: number | null;
  line: number | null;
  /** The srt-doctor command that repairs it, or null. */
  fix: string | null;
}
export interface CheckOptions {
  maxChars?: number;
  maxLines?: number;
  maxCps?: number;
  minDuration?: number;
  repeat?: number;
}
export interface CheckResult {
  ok: boolean;
  errors: number;
  warnings: number;
  infos: number;
  issues: Issue[];
}
export interface FixOptions {
  /** Milliseconds left between two cues that overlapped. Default 1. */
  gap?: number;
  keepTags?: boolean;
  /** Remove text repeated 3 or more times in a row. */
  dedupe?: boolean;
}
export const DEFAULTS: Required<CheckOptions>;
export const RULES: Record<string, { severity: Severity; fix: string | null }>;
export function parse(input: string | Uint8Array, options?: { encoding?: string }): SubtitleDocument;
export function check(doc: SubtitleDocument, options?: CheckOptions): CheckResult;
export function fix(doc: SubtitleDocument, options?: FixOptions): { doc: SubtitleDocument; changes: Record<string, number> };
export function split(cues: Cue[], options?: { maxWords?: number }): Cue[];
export function wrap(cues: Cue[], options?: { maxChars?: number; maxLines?: number }): Cue[];
export function merge(cues: Cue[], options?: { minDuration?: number; maxGap?: number }): Cue[];
export function shift(cues: Cue[], options: { offset: number; from?: number }): Cue[];
export function sync(cues: Cue[], points: [[number, number], [number, number]]): Cue[];
export function toSrt(cues: Cue[], options?: { from?: "srt" | "vtt" }): string;
export function toVtt(cues: Cue[], options?: { from?: "srt" | "vtt" }): string;
export function stringify(cues: Cue[], format?: "srt" | "vtt", options?: { from?: "srt" | "vtt" }): string;
export function formatTime(ms: number, separator?: "," | "."): string;
export function parseTime(text: string): number | null;
export function parseDuration(value: string | number): number;
