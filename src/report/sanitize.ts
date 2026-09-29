/**
 * Untrusted-content handling for renderers (HLD §5.6, DD §6.11.5, M-82).
 * API content (x-untrusted fields) is never interpreted: it is stripped of terminal controls for
 * text/SARIF/Code Quality and placed only inside code spans or fenced blocks in Markdown.
 */

// ESC-based sequences: CSI, OSC (terminated by BEL or ST), DCS/SOS/PM/APC strings, and 2-byte escapes.
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][\s\S]*?(?:\x07|\x1b\\|$)|\x1b[PX^_][\s\S]*?(?:\x1b\\|$)|\x1b[@-Z\\-_]|\x9b[0-?]*[ -/]*[@-~]|\x9d[\s\S]*?(?:\x07|\x9c|$)/g;
// C0 (except TAB and LF), DEL, C1 controls
const CONTROL_RE = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
// zero-width characters and bidirectional controls that could splice or hide text
const INVISIBLE_RE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** Remove terminal escape sequences, control characters and invisible characters. */
export function stripControls(s: string): string {
  return s.replace(ANSI_RE, '').replace(CONTROL_RE, '').replace(INVISIBLE_RE, '');
}

/** Any JSON value → a single safe display string (for text, SARIF and Code Quality renderers). */
export function untrustedText(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return stripControls(s ?? 'null');
}

function longestRun(s: string, ch: string): number {
  let max = 0;
  let cur = 0;
  for (const c of s) {
    if (c === ch) { cur++; if (cur > max) max = cur; } else cur = 0;
  }
  return max;
}

/** Inline code span whose fence is one backtick longer than the longest backtick run in the value. */
export function mdInlineCode(value: unknown): string {
  const s = untrustedText(value).replace(/\r?\n/g, ' ');
  const fence = '`'.repeat(longestRun(s, '`') + 1);
  const pad = s.startsWith('`') || s.endsWith('`') || s.startsWith(' ') || s.endsWith(' ') ? ' ' : '';
  return `${fence}${pad}${s}${pad}${fence}`;
}

/** Fenced block of `~` characters longer than any `~` run in the value. */
export function mdFencedBlock(value: unknown, info = ''): string {
  const s = typeof value === 'string' ? stripControls(value) : stripControls(JSON.stringify(value, null, 2) ?? 'null');
  const fence = '~'.repeat(Math.max(3, longestRun(s, '~') + 1));
  return `${fence}${info}\n${s}\n${fence}`;
}

/** Escape CLI-authored text for Markdown so it cannot create mentions, references, HTML, links or tables. */
export function mdEscape(s: string): string {
  return stripControls(s).replace(/[\\`*_{}[\]()<>#+!|@~]/g, (c) => `\\${c}`);
}
