/**
 * Untrusted-content handling for renderers (AD §16.6). API content is never interpreted: text, SARIF and Code Quality
 * strip terminal controls; Markdown places it only in code spans or fenced blocks.
 */
import type { Json } from '../util/index.ts';

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const CSI8 = String.fromCharCode(0x9b);
const OSC8 = String.fromCharCode(0x9d);
const ST8 = String.fromCharCode(0x9c);

/** A character class of code point ranges, built at run time so the source holds no control characters. */
function charClass(ranges: readonly (readonly [number, number])[]): string {
  return ranges.map(([from, to]) => `\\u${hex(from)}-\\u${hex(to)}`).join('');
}

function hex(code: number): string {
  return code.toString(16).padStart(4, '0');
}

/** CSI, OSC (BEL or ST terminated), DCS/SOS/PM/APC strings, two-byte escapes and 8-bit CSI/OSC. */
const ANSI = new RegExp(
  [
    `${ESC}\\[[0-?]*[ -/]*[@-~]`,
    `${ESC}\\][\\s\\S]*?(?:${BEL}|${ESC}\\\\|$)`,
    `${ESC}[PX^_][\\s\\S]*?(?:${ESC}\\\\|$)`,
    `${ESC}[@-Z\\\\-_]`,
    `${CSI8}[0-?]*[ -/]*[@-~]`,
    `${OSC8}[\\s\\S]*?(?:${BEL}|${ST8}|$)`,
  ].join('|'),
  'g',
);
/** C0 controls except TAB and LF, DEL, C1 controls. */
const CONTROL = new RegExp(
  `[${charClass([
    [0x00, 0x08],
    [0x0b, 0x1f],
    [0x7f, 0x9f],
  ])}]`,
  'g',
);
/** Zero-width characters and bidirectional controls that could hide or reorder text. */
const INVISIBLE = new RegExp(
  `[${charClass([
    [0x200b, 0x200f],
    [0x202a, 0x202e],
    [0x2060, 0x2064],
    [0x2066, 0x2069],
    [0xfeff, 0xfeff],
  ])}]`,
  'g',
);

/** Removes terminal escape sequences, control characters and invisible characters. */
export function stripControls(text: string): string {
  return text.replaceAll(ANSI, '').replaceAll(CONTROL, '').replaceAll(INVISIBLE, '');
}

/** Any JSON value as one safe display string. */
export function untrustedText(value: Json): string {
  return stripControls(typeof value === 'string' ? value : JSON.stringify(value));
}

function longestRun(text: string, char: string): number {
  let longest = 0;
  let current = 0;
  for (const c of text) {
    current = c === char ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}

/** Inline code span whose fence is longer than any backtick run in the value; newlines become spaces. */
export function mdInlineCode(value: Json): string {
  const text = untrustedText(value).replaceAll(/\r?\n/g, ' ');
  const fence = '`'.repeat(longestRun(text, '`') + 1);
  const pad = /^[` ]|[` ]$/.test(text) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Fenced block of `~` longer than any `~` run in the value. */
export function mdFencedBlock(value: Json): string {
  const text = typeof value === 'string' ? stripControls(value) : stripControls(JSON.stringify(value, null, 2));
  const fence = '~'.repeat(Math.max(3, longestRun(text, '~') + 1));
  return `${fence}\n${text}\n${fence}`;
}

/** Escapes CLI-authored text so it cannot form mentions, references, HTML, links, emphasis or tables. */
export function mdEscape(text: string): string {
  return stripControls(text).replaceAll(/[\\`*_{}[\]()<>#+!|@~&-]/g, (char) => `\\${char}`);
}
