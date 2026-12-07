/**
 * The CLI's canonical serializer and comment-preserving edits as they were on yaml 2.9.1 (`src/yaml/serialize.ts` and
 * `edit.ts` before they moved to `@api-spec/yaml`'s `stringify` and `patch`, stage S7b), frozen as test code: the oracle
 * of `@api-spec/yaml`'s `patch` differential (`packages/yaml/test/patch/`), which lists every difference by cause. Its
 * strict check is the CLI's `parseYaml`. Not part of the CLI; `yaml` is a devDependency for these oracles only.
 */
import {
  Document,
  isCollection,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parse,
  parseDocument,
  visit,
  type Node,
  type Pair,
  type Scalar,
  type ToStringOptions,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import type { Finding } from '../../src/report/index.ts';
import { childPointer, parsePointer, type Json } from '../../src/util/index.ts';
import { hasHeader, parseYaml, stripHeader, withHeader } from '../../src/yaml/index.ts';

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

/** Canonical YAML text of a JSON value, keys in the value's order. */
export function oracleSerializeYaml(value: Json, options: { readonly header?: boolean } = {}): string {
  return stringifyDocument(new Document(value, { version: '1.2', ...NODE_OPTIONS }), options.header === true);
}

type YamlEdit =
  /** Replace the node at the pointer, or add a map member that does not exist (at the end of the map). */
  | { readonly op: 'set'; readonly pointer: string; readonly value: Json }
  /** Add a node that must not exist: a map member (before the member `before`, else last) or an array element (`-` appends). */
  | { readonly op: 'insert'; readonly pointer: string; readonly value: Json; readonly before?: string }
  /** Remove a node that must exist, with its comments. */
  | { readonly op: 'delete'; readonly pointer: string };

type EditFailure = 'parse' | 'bad-pointer' | 'missing' | 'exists' | 'not-container';

/** Ordered keys by map pointer; keys not listed keep their relative order after the listed ones. */
type KeyOrderPlan = ReadonlyMap<string, readonly string[]>;

type EditResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly index: number; readonly reason: EditFailure; readonly findings: readonly Finding[] };

interface EditOptions {
  /** Computes the key order of the edited value (the canonical planner) */
  readonly order?: (value: Json) => KeyOrderPlan;
}

type Container = YAMLMap | YAMLSeq;

/** Key of a member; after a strict parse every key is a string scalar, whose text is its value. */
function keyText(pair: Pair): string {
  return String(pair.key);
}

function memberIndex(map: YAMLMap, key: string): number {
  return map.items.findIndex((pair) => keyText(pair) === key);
}

function elementIndex(segment: string): number | undefined {
  return /^(0|[1-9]\d*)$/.test(segment) ? Number(segment) : undefined;
}

function childOf(node: unknown, segment: string): unknown {
  if (isMap(node)) return node.items[memberIndex(node, segment)]?.value;
  if (isSeq(node)) return node.items[elementIndex(segment) ?? -1];
  return undefined;
}

function nodeAt(document: Document, segments: readonly string[]): unknown {
  return segments.reduce((node: unknown, segment) => childOf(node, segment), document.contents);
}

/** Carries the comments of a replaced node over to its replacement. */
function keepComments(previous: unknown, next: Node): Node {
  if (isNode(previous)) Object.assign(next, { commentBefore: previous.commentBefore, comment: previous.comment });
  return next;
}

interface Target {
  readonly document: Document;
  readonly parent: Container;
  readonly segment: string;
}

function setIn(target: Target, value: Json): EditFailure | undefined {
  const { document, parent, segment } = target;
  if (isMap(parent)) {
    const index = memberIndex(parent, segment);
    const pair = parent.items[index];
    if (pair === undefined) parent.items.push(document.createPair(segment, value, NODE_OPTIONS));
    else pair.value = keepComments(pair.value, document.createNode(value, NODE_OPTIONS));
    return undefined;
  }
  const index = elementIndex(segment) ?? -1;
  if (index < 0 || index >= parent.items.length) return 'missing';
  parent.items[index] = keepComments(parent.items[index], document.createNode(value, NODE_OPTIONS));
  return undefined;
}

function insertIn(target: Target, value: Json, before: string | undefined): EditFailure | undefined {
  const { document, parent, segment } = target;
  if (isMap(parent)) return insertMember({ document, parent, segment }, value, before);
  const index = segment === '-' ? parent.items.length : (elementIndex(segment) ?? -1);
  if (index < 0 || index > parent.items.length) return 'missing';
  parent.items.splice(index, 0, document.createNode(value, NODE_OPTIONS));
  return undefined;
}

function insertMember(
  target: { readonly document: Document; readonly parent: YAMLMap; readonly segment: string },
  value: Json,
  before: string | undefined,
): EditFailure | undefined {
  const { document, parent, segment } = target;
  if (memberIndex(parent, segment) >= 0) return 'exists';
  const at = before === undefined ? -1 : memberIndex(parent, before);
  parent.items.splice(at < 0 ? parent.items.length : at, 0, document.createPair(segment, value, NODE_OPTIONS));
  return undefined;
}

function deleteIn(target: Target): EditFailure | undefined {
  const { parent, segment } = target;
  const index = isMap(parent) ? memberIndex(parent, segment) : (elementIndex(segment) ?? -1);
  if (index < 0 || index >= parent.items.length) return 'missing';
  parent.items.splice(index, 1);
  return undefined;
}

function applyEdit(document: Document, edit: YamlEdit): EditFailure | undefined {
  const segments = parsePointer(edit.pointer);
  if (segments === undefined) return 'bad-pointer';
  const segment = segments.at(-1);
  if (segment === undefined) return edit.op === 'set' ? replaceRoot(document, edit.value) : 'not-container';
  return editMember(document, edit, { parentPath: segments.slice(0, -1), segment });
}

function editMember(
  document: Document,
  edit: YamlEdit,
  at: { readonly parentPath: readonly string[]; readonly segment: string },
): EditFailure | undefined {
  const { segment } = at;
  const parent = nodeAt(document, at.parentPath);
  if (!isMap(parent) && !isSeq(parent)) return parent === undefined ? 'missing' : 'not-container';
  const target = { document, parent, segment };
  if (edit.op === 'set') return setIn(target, edit.value);
  return edit.op === 'insert' ? insertIn(target, edit.value, edit.before) : deleteIn(target);
}

function replaceRoot(document: Document, value: Json): undefined {
  document.contents = keepComments(document.contents, document.createNode(value, NODE_OPTIONS));
  return undefined;
}

function orderMaps(node: unknown, pointer: string, plan: KeyOrderPlan): void {
  if (isSeq(node)) node.items.forEach((item, index) => orderMaps(item, childPointer(pointer, index), plan));
  if (!isMap(node)) return;
  const order = plan.get(pointer);
  if (order !== undefined) {
    const rank = (pair: Pair): number => {
      const at = order.indexOf(keyText(pair));
      return at < 0 ? order.length : at;
    };
    node.items.sort((a, b) => rank(a) - rank(b));
  }
  for (const pair of node.items) orderMaps(pair.value, childPointer(pointer, keyText(pair)), plan);
}

function firstKey(document: Document): Node | undefined {
  const key = isMap(document.contents) ? document.contents.items[0]?.key : undefined;
  return isNode(key) ? key : undefined;
}

/** The comment above the first entry describes the file: it is detached before reordering ... */
function takeFileComment(document: Document): string | null | undefined {
  const key = firstKey(document);
  const comment = key?.commentBefore;
  if (key !== undefined) delete key.commentBefore;
  return comment;
}

/** ... and put back above whichever entry is first afterwards. */
function putFileComment(document: Document, comment: string | null | undefined): void {
  const key = firstKey(document);
  if (key !== undefined && typeof comment === 'string') key.commentBefore = comment;
}

function failure(index: number, reason: EditFailure, findings: readonly Finding[] = []): EditResult {
  return { ok: false, index, reason, findings };
}

/** Applies edits in order (all or nothing) and returns the canonical text with comments kept. */
export function oracleEditYaml(text: string, edits: readonly YamlEdit[], options: EditOptions = {}): EditResult {
  const strict = parseYaml(text);
  if (!strict.ok) return failure(-1, 'parse', strict.findings);
  const document = parseDocument(stripHeader(text), { version: '1.2' });
  for (const [index, edit] of edits.entries()) {
    const failed = applyEdit(document, edit);
    if (failed !== undefined) return failure(index, failed);
  }
  const header = hasHeader(text);
  const edited = stringifyDocument(document, header);
  if (options.order === undefined) return { ok: true, text: edited };
  const fileComment = takeFileComment(document);
  orderMaps(document.contents, '', options.order(parseYaml(edited).value));
  putFileComment(document, fileComment);
  return { ok: true, text: stringifyDocument(document, header) };
}
