/**
 * A linear reader for the canonical YAML subset the serializer writes (AD §5.7): block maps and sequences, one scalar
 * per line (plain, single- or double-quoted), block literals (`|`, `|-`, `|+`), `{}` and `[]`. It exists for speed: the
 * merge driver reads three sides of files up to tens of thousands of lines in one process per file (AD UC-19), and the
 * general parser composes a full node tree first.
 *
 * Contract: for any text it accepts, the value is exactly the value of `parseYaml` on that text, and `parseYaml` would
 * report nothing. Anything outside the subset or doubtful (comments, blank lines, tabs, flow collections, anchors,
 * tags, multi-line plain or quoted scalars, explicit keys, duplicate keys, non-string keys, numbers that are not plain
 * decimals, conflict or document markers, control characters) returns `undefined`, and the caller parses with the
 * general parser. It also returns the line of every map entry and sequence item, so conflict rendering finds the
 * blocks of a canonical text without parsing it again.
 */
import { setOwn, type Json, type MutableJsonObject } from '../util/index.ts';

/** The line (0-based) where an entry or item starts, and the entries or items of its value. */
export interface LineNode {
  readonly line: number;
  readonly items: readonly LineNode[];
}

export interface CanonicalRead {
  readonly value: Json;
  /** The root (line 0) with every entry and item */
  readonly root: LineNode;
}

/** Nesting beyond this is left to the general parser (which limits it at `MAX_YAML_DEPTH`). */
const MAX_DEPTH = 200;
/** YAML limits implicit keys to 1024 characters; longer keys are left to the general parser. */
const MAX_KEY = 1000;

/** Characters the subset never holds raw: controls (TAB and CR included), NBSP, line separators, BOM. */
// oxlint-disable-next-line no-control-regex -- control characters are exactly what the subset refuses
const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u00a0\u2028\u2029\ufeff]/;
/** Conflict markers, document markers and directives at a line start. */
const MARKERS = /^(?:<{7}|={7}|>{7}|\|{7}|---|\.\.\.|%)/m;
/** First characters a plain scalar cannot have. */
const INDICATORS: ReadonlySet<string> = new Set(',[]{}#&*!|>\'"%@`'.split(''));
const NULL = /^(?:~|[Nn]ull|NULL)$/;
const BOOL = /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/;
const INT = /^[-+]?[0-9]+$/;
const FLOAT = /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*|(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+)$/;
/** Other core-schema forms (octal, hexadecimal, infinity, NaN): left to the general parser. */
const OTHER_NUMBER = /^(?:0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/;
const LITERAL = /^\|[-+]?$/;

/** Thrown (one shared instance) when the text leaves the subset; caught by `readCanonical`. */
const BAIL = new Error('outside the canonical YAML subset');

function bail(): never {
  throw BAIL;
}

class Cursor {
  readonly lines: readonly string[];
  at = 0;
  constructor(lines: readonly string[]) {
    this.lines = lines;
  }

  line(row: number): string {
    /* v8 ignore next -- every caller reads a row below `lines.length` (loops and `at < lines.length` checks) */
    return this.lines[row] ?? '';
  }

  /** Indentation of a structural line; a blank or comment line is outside the subset. */
  indent(row: number): number {
    const line = this.line(row);
    const indent = spaces(line);
    if (indent === line.length || line.charCodeAt(indent) === 35) bail();
    return indent;
  }

  /** Whether another structural line follows at more than `column` (`false` at the end). */
  deeper(column: number): boolean {
    return this.at < this.lines.length && this.indent(this.at) > column;
  }
}

function spaces(line: string): number {
  let index = 0;
  while (line.charCodeAt(index) === 32) index++;
  return index;
}

interface Read {
  readonly value: Json;
  readonly items: readonly LineNode[];
}

const LEAF: readonly LineNode[] = [];

function scalar(value: Json): Read {
  return { value, items: LEAF };
}

/** Whether a plain scalar may start with this text in block context. */
function plainStart(text: string): boolean {
  const first = text.charAt(0);
  if (first === '' || first === ' ' || INDICATORS.has(first)) return false;
  return !'-?:'.includes(first) || (text.length > 1 && text.charAt(1) !== ' ');
}

function validPlain(text: string): boolean {
  return plainStart(text) && !text.endsWith(' ') && !text.includes(' #') && !text.includes(': ') && !text.endsWith(':');
}

function number(text: string, parse: (text: string) => number, integer: boolean): Json {
  const value = parse(text);
  if (!Number.isFinite(value) || (integer && !Number.isSafeInteger(value))) bail();
  return value;
}

/** The core-schema value of a plain scalar (YAML 1.2, as the `yaml` library resolves it). */
function plainValue(text: string): Json {
  if (NULL.test(text)) return null;
  if (BOOL.test(text)) return text.startsWith('t') || text.startsWith('T');
  if (INT.test(text)) return number(text, (digits) => parseInt(digits, 10), true);
  if (FLOAT.test(text)) return number(text, parseFloat, false);
  if (OTHER_NUMBER.test(text)) bail();
  return text;
}

/** A single-quoted scalar from `start` (the quote): its text and the index after the closing quote. */
function singleQuoted(text: string, start: number): readonly [string, number] {
  let out = '';
  let from = start + 1;
  for (;;) {
    const quote = text.indexOf("'", from);
    if (quote < 0) bail();
    out += text.slice(from, quote);
    if (text.charAt(quote + 1) !== "'") return [out, quote + 1];
    out += "'";
    from = quote + 2;
  }
}

const ESCAPES: Readonly<Record<string, string>> = {
  '0': '\u0000',
  a: '\u0007',
  b: '\b',
  t: '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
  e: '\u001b',
  ' ': ' ',
  '"': '"',
  '/': '/',
  '\\': '\\',
  N: '\u0085',
  _: '\u00a0',
  L: '\u2028',
  P: '\u2029',
};

const HEX_LENGTH: Readonly<Record<string, number>> = { x: 2, u: 4, U: 8 };

/** One escape after a backslash at `at`: its text and the index after it. */
function escape(text: string, at: number): readonly [string, number] {
  const code = text.charAt(at + 1);
  const simple = ESCAPES[code];
  if (simple !== undefined) return [simple, at + 2];
  const length = HEX_LENGTH[code] ?? bail();
  const hex = text.slice(at + 2, at + 2 + length);
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== length) bail();
  const point = parseInt(hex, 16);
  if (point > 0x10ffff) bail();
  return [String.fromCodePoint(point), at + 2 + length];
}

/** A double-quoted scalar from `start` (the quote): its text and the index after the closing quote. */
function doubleQuoted(text: string, start: number): readonly [string, number] {
  let out = '';
  let from = start + 1;
  for (;;) {
    const stop = nextStop(text, from);
    out += text.slice(from, stop);
    if (text.charAt(stop) === '"') return [out, stop + 1];
    const [escaped, next] = escape(text, stop);
    out += escaped;
    from = next;
  }
}

function nextStop(text: string, from: number): number {
  const quote = text.indexOf('"', from);
  const slash = text.indexOf('\\', from);
  if (quote < 0) bail();
  return slash >= 0 && slash < quote ? slash : quote;
}

/** A quoted scalar at the start of `text`: its value and the index after it. */
function quoted(text: string): readonly [string, number] {
  return text.startsWith("'") ? singleQuoted(text, 0) : doubleQuoted(text, 0);
}

function isQuote(text: string): boolean {
  return text.startsWith("'") || text.startsWith('"');
}

/** A map entry's key and the text after `:` (`''` or `' value'`), or `undefined` when `text` is no map entry. */
function entryOf(text: string): readonly [string, string] | undefined {
  if (isQuote(text)) {
    const [key, end] = quoted(text);
    return text.charAt(end) === ':' ? [key, text.slice(end + 1)] : undefined;
  }
  const colon = text.indexOf(': ');
  if (colon >= 0) return [text.slice(0, colon), text.slice(colon + 1)];
  return text.endsWith(':') ? [text.slice(0, -1), ''] : undefined;
}

/** Whether a plain key reads as that string (a key the general parser reads as another type is refused there). */
function plainKey(key: string): boolean {
  return validPlain(key) && typeof plainValue(key) === 'string';
}

/** The key and the rest of a map entry line, checked. */
function entry(text: string): readonly [string, string] {
  const found = entryOf(text) ?? bail();
  const [key, rest] = found;
  if (rest !== '' && !rest.startsWith(' ')) bail();
  if (key.length > MAX_KEY || !(isQuote(text) || plainKey(key))) bail();
  return found;
}

/** An inline scalar or empty collection; consumes its line (a block literal, its block too). */
function inline(cursor: Cursor, text: string, column: number): Json {
  const row = cursor.at;
  if (LITERAL.test(text)) return literal(cursor, text, column);
  cursor.at = row + 1;
  if (cursor.deeper(column)) bail();
  if (text === '{}') return {};
  if (text === '[]') return [];
  if (isQuote(text)) {
    const [value, end] = quoted(text);
    return end === text.length ? value : bail();
  }
  return validPlain(text) ? plainValue(text) : bail();
}

/** The content indentation of a block literal: its first non-empty line's, which must be `column + 2` or more. */
function literalIndent(cursor: Cursor, from: number, column: number): number {
  for (let row = from; row < cursor.lines.length; row++) {
    const line = cursor.line(row);
    if (line !== '') return spaces(line) >= column + 2 ? spaces(line) : bail();
  }
  return bail();
}

/** A block literal (`|`, `|-`, `|+`) whose header is on the cursor's line. */
function literal(cursor: Cursor, header: string, column: number): string {
  const indent = literalIndent(cursor, cursor.at + 1, column);
  const body: string[] = [];
  let row = cursor.at + 1;
  for (; row < cursor.lines.length; row++) {
    const line = cursor.line(row);
    const own = spaces(line);
    if (line !== '' && own === line.length) bail();
    if (line !== '' && own < indent) break;
    body.push(line.slice(indent));
  }
  cursor.at = row;
  return chomp(body, header);
}

function chomp(body: readonly string[], header: string): string {
  let end = body.length;
  // the body holds its first content line (`literalIndent` found it), so `end` stays above 0
  while (body[end - 1] === '') end--;
  const text = body.slice(0, end).join('\n');
  if (header === '|-') return text;
  return header === '|+' ? `${text}${'\n'.repeat(body.length - end + 1)}` : `${text}\n`;
}

/** The block collection on the cursor's line, whose content starts at `column`. */
function collection(cursor: Cursor, column: number, depth: number): Read {
  if (depth > MAX_DEPTH) bail();
  return cursor.line(cursor.at).startsWith('- ', column) ? sequence(cursor, column, depth) : map(cursor, column, depth);
}

/** The value after `key:` with nothing on its line: a deeper block collection, else `null`. */
function nested(cursor: Cursor, column: number, depth: number): Read {
  cursor.at += 1;
  if (!cursor.deeper(column)) return scalar(null);
  return collection(cursor, cursor.indent(cursor.at), depth + 1);
}

/** Whether the next structural line continues a collection at `column` (bails on a deeper one). */
function continues(cursor: Cursor, column: number): boolean {
  if (cursor.at >= cursor.lines.length) return false;
  const indent = cursor.indent(cursor.at);
  if (indent > column) bail();
  return indent === column;
}

function map(cursor: Cursor, column: number, depth: number): Read {
  const value: MutableJsonObject = {};
  const seen = new Set<string>();
  const items: LineNode[] = [];
  do {
    const line = cursor.at;
    const [key, rest] = entry(cursor.line(line).slice(column));
    if (seen.has(key)) bail();
    seen.add(key);
    const child = rest === '' ? nested(cursor, column, depth) : scalar(inline(cursor, rest.slice(1), column));
    setOwn(value, key, child.value);
    items.push({ line, items: child.items });
  } while (continues(cursor, column));
  return { value, items };
}

/** A sequence item's content: a compact nested sequence or map, or an inline scalar. */
function item(cursor: Cursor, text: string, column: number, depth: number): Read {
  if (text.startsWith('- ') || entryOf(text) !== undefined) return collection(cursor, column + 2, depth + 1);
  return scalar(inline(cursor, text, column));
}

function sequence(cursor: Cursor, column: number, depth: number): Read {
  const value: Json[] = [];
  const items: LineNode[] = [];
  do {
    const line = cursor.at;
    const text = cursor.line(line).slice(column);
    if (!text.startsWith('- ') || text.startsWith('-  ')) bail();
    const child = item(cursor, text.slice(2), column, depth);
    value.push(child.value);
    items.push({ line, items: child.items });
  } while (continues(cursor, column));
  return { value, items };
}

function root(cursor: Cursor): Read {
  const text = cursor.line(0);
  if (cursor.lines.length === 1 && (text === '{}' || text === '[]')) return scalar(text === '{}' ? {} : []);
  if (cursor.indent(0) !== 0) bail();
  // a collection at column 0 runs to the end: no line can be less indented, a deeper one is refused
  return collection(cursor, 0, 0);
}

/**
 * Reads a canonical text (without the generated-file header); `undefined` when the text is outside the subset, which
 * says nothing about its validity.
 */
export function readCanonical(text: string): CanonicalRead | undefined {
  if (UNSAFE.test(text) || MARKERS.test(text)) return undefined;
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length === 0) return undefined;
  try {
    const read = root(new Cursor(lines));
    return { value: read.value, root: { line: 0, items: read.items } };
  } catch {
    // a refusal (BAIL), or anything unexpected: either way the strict parser decides
    return undefined;
  }
}
