/**
 * The canonical serializer (AD §5.7): yaml 2.9.1 with pinned options. UTF-8, LF, 2-space indentation, sequences
 * indented under their key, no line wrapping, one final newline, no blank lines, no document markers.
 *
 * Style rule (one stable rule, chosen over the abbreviated flow style of some AD examples): every non-empty collection
 * is block style; empty collections are `{}` and `[]`. Strings are plain when both a YAML 1.2 core reader and a YAML 1.1
 * reader (`yes`, `on`, `2026-01-01`, `0b1` are not strings there) read them back as the same string, else single-quoted;
 * they are double-quoted when they hold characters plain or single-quoted style cannot carry (controls, NBSP, line
 * separators, BOM) or when a multi-line string has trailing blanks on a line. Other multi-line strings are block
 * literals (`|`, `|-`, `|+`).
 * The serializer writes keys in the order of the value: ordering is the planner's job (`normalize`).
 */
import { Document, isCollection, isScalar, parse, visit, type Scalar, type ToStringOptions } from 'yaml';
import type { Json } from '../util/index.ts';
import { withHeader } from './header.ts';

export const SERIALIZER_ID = 'yaml@2.9.1';

export const SERIALIZER_OPTIONS = {
  indent: 2,
  indentSeq: true,
  lineWidth: 0,
  minContentWidth: 0,
  singleQuote: true,
  blockQuote: 'literal',
  defaultStringType: 'PLAIN',
  defaultKeyType: null,
  directives: false,
  nullStr: 'null',
  trueStr: 'true',
  falseStr: 'false',
} as const satisfies ToStringOptions;

const YAML11_WORDS = /^(?:[yYnN]|[yY]es|YES|[nN]o|NO|[tT]rue|TRUE|[fF]alse|FALSE|[oO]n|ON|[oO]ff|OFF|~|[nN]ull|NULL)$/;
/** Characters plain, single-quoted and block styles must not carry: C0/C1 controls except TAB and LF, NBSP, line and paragraph separators, BOM, CR. */
const UNSAFE = new RegExp(
  `[${[
    [0x00, 0x08],
    [0x0b, 0x1f],
    [0x7f, 0x9f],
    [0xa0, 0xa0],
    [0x2028, 0x2029],
    [0xfeff, 0xfeff],
  ]
    .map(([from = 0, to = 0]) => `\\u${from.toString(16).padStart(4, '0')}-\\u${to.toString(16).padStart(4, '0')}`)
    .join('')}]`,
);
const yaml11Cache = new Map<string, boolean>();
/** Entries kept by the YAML 1.1 check cache before it is cleared. */
export const YAML11_CACHE_LIMIT = 10_000;

function readsAsOtherType(value: string): boolean {
  const cached = yaml11Cache.get(value);
  if (cached !== undefined) return cached;
  let other: boolean;
  try {
    other = parse(value, { version: '1.1' }) !== value;
  } catch {
    other = true;
  }
  if (yaml11Cache.size >= YAML11_CACHE_LIMIT) yaml11Cache.clear();
  yaml11Cache.set(value, other);
  return other;
}

/** The quoting a string needs beyond what the library chooses (see the module comment). */
export function forcedQuote(value: string): 'double' | 'single' | undefined {
  if (UNSAFE.test(value)) return 'double';
  if (value.includes('\n')) return value.split('\n').some((line) => /[ \t]$/.test(line)) ? 'double' : undefined;
  if (YAML11_WORDS.test(value)) return 'single';
  return /^[-+.\d]/.test(value) && value.length <= 64 && readsAsOtherType(value) ? 'single' : undefined;
}

const QUOTE_TYPE = { double: 'QUOTE_DOUBLE', single: 'QUOTE_SINGLE' } as const;

function applyQuote(node: Scalar, value: string): void {
  const quote = forcedQuote(value);
  if (quote !== undefined) node.type = QUOTE_TYPE[quote];
}

/** Resets every node to the canonical style; values and comments are untouched. */
export function canonicalStyles(document: Document): void {
  visit(document, {
    Node(_key, node) {
      node.spaceBefore = false;
      if (isCollection(node)) node.flow = node.items.length === 0;
      if (isScalar(node)) {
        delete node.format;
        delete node.type;
        if (typeof node.value === 'string') applyQuote(node, node.value);
      }
    },
  });
}

/**
 * Node creation from values: an object or array met twice is written twice, never as an anchor and alias (tree files
 * refuse anchors, IN-003, and bundle outputs are read by tools that may not resolve them).
 */
export const NODE_OPTIONS = { aliasDuplicateObjects: false } as const;

/** Canonical text of a document (styles reset in place); `header` prepends the generated-file header. */
export function stringifyDocument(document: Document, header = false): string {
  canonicalStyles(document);
  const body = document.toString(SERIALIZER_OPTIONS);
  return header ? withHeader(body) : body;
}

export interface SerializeOptions {
  /** Prepend the generated-file header (AD §4.4) */
  readonly header?: boolean;
}

/** Canonical YAML text of a JSON value, keys in the value's order. */
export function serializeYaml(value: Json, options: SerializeOptions = {}): string {
  return stringifyDocument(new Document(value, { version: '1.2', ...NODE_OPTIONS }), options.header === true);
}
