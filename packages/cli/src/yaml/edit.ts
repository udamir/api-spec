/**
 * Comment-preserving edits of authored YAML (migrations, MCD §3 principle 6): set, insert and delete at a JSON Pointer
 * on the document AST, so every comment stays with the node it describes. The result is in canonical form (styles of
 * the serializer); an optional key-order plan (from `normalize`) reorders maps, moving each entry with its comments.
 * A generated-file header, when present, stays the first line.
 */
import {
  isMap,
  isNode,
  isSeq,
  parseDocument,
  type Document,
  type Node,
  type Pair,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import type { Finding } from '../report/index.ts';
import { childPointer, parsePointer, type Json } from '../util/index.ts';
import { hasHeader, stripHeader } from './header.ts';
import { parseYaml } from './parse.ts';
import { NODE_OPTIONS, stringifyDocument } from './serialize.ts';

export type YamlEdit =
  /** Replace the node at the pointer, or add a map member that does not exist (at the end of the map). */
  | { readonly op: 'set'; readonly pointer: string; readonly value: Json }
  /** Add a node that must not exist: a map member (before the member `before`, else last) or an array element (`-` appends). */
  | { readonly op: 'insert'; readonly pointer: string; readonly value: Json; readonly before?: string }
  /** Remove a node that must exist, with its comments. */
  | { readonly op: 'delete'; readonly pointer: string };

export type EditFailure = 'parse' | 'bad-pointer' | 'missing' | 'exists' | 'not-container';

/** Ordered keys by map pointer; keys not listed keep their relative order after the listed ones. */
export type KeyOrderPlan = ReadonlyMap<string, readonly string[]>;

export type EditResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly index: number; readonly reason: EditFailure; readonly findings: readonly Finding[] };

export interface EditOptions {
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
export function editYaml(text: string, edits: readonly YamlEdit[], options: EditOptions = {}): EditResult {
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
