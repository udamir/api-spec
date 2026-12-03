/**
 * Comments in the merge (AD §12.2 step 4; MCD §3 principle 6: comments survive). A comment belongs to the node it
 * precedes (`before`), to the key's line (`key`) or follows the node (`after`), keyed by the node's identity path; the
 * document's leading and trailing comments belong to the root (`''`). Each slot merges like a text field: one side
 * changed it → taken; both → line diff3 (MG-011), overlapping → MG-007. A comment of a removed node goes with the
 * node. The generated-file header is not a comment here: it is a fixed line (AD §4.4).
 */
import { Document, isMap, isNode, isScalar, isSeq, parseDocument } from 'yaml';
import { ROOT_CONTEXTS, type RootKind } from '../oas/index.ts';
import { optional, zip, type Json } from '../util/index.ts';
import { NODE_OPTIONS, stripHeader } from '../yaml/index.ts';
import { childVisits, rootPlace, type Visit } from './places.ts';
import { mergeText } from './text.ts';

export type CommentSlot = 'before' | 'key' | 'after';
export const COMMENT_SLOTS: readonly CommentSlot[] = ['before', 'key', 'after'];
export type NodeComments = Readonly<Partial<Record<CommentSlot, string>>>;
export type CommentMap = ReadonlyMap<string, NodeComments>;

export const NO_COMMENTS: CommentMap = new Map();

/** `#` at a line start or after a blank: a comment, unless inside quoted text (false positives only cost time). */
const COMMENT = /(?:^|[ \t])#/m;

/** Whether a text may hold comments besides the generated-file header. */
export function mayHaveComments(text: string): boolean {
  return COMMENT.test(stripHeader(text));
}

interface Commented {
  commentBefore?: string | null;
  comment?: string | null;
}

function join(...texts: readonly (string | null | undefined)[]): string | undefined {
  const present = texts.filter((text) => typeof text === 'string' && text !== '');
  return present.length === 0 ? undefined : present.join('\n');
}

type Collected = Map<string, Partial<Record<CommentSlot, string>>>;

function add(out: Collected, path: string, slot: CommentSlot, text: string | null | undefined): void {
  const slots = out.get(path) ?? {};
  const merged = join(slots[slot], text);
  if (merged !== undefined) out.set(path, { ...slots, [slot]: merged });
}

function commented(node: unknown): Commented {
  return isNode(node) ? node : {};
}

type Lead = string | null | undefined;

function collectMap(out: Collected, node: unknown, visit: Visit, lead: Lead): void {
  if (!isMap(node)) return;
  for (const [index, [pair, child]] of zip(node.items, childVisits(visit)).entries()) {
    const path = child.place.path;
    const key = commented(pair.key);
    add(out, path, 'before', join(index === 0 ? lead : undefined, key.commentBefore));
    add(out, path, 'key', key.comment);
    if (isScalar(pair.value)) add(out, path, 'key', pair.value.commentBefore);
    add(out, path, 'after', commented(pair.value).comment);
    collect(out, pair.value, child, true);
  }
}

function collectSeq(out: Collected, node: unknown, visit: Visit, lead: Lead): void {
  if (!isSeq(node)) return;
  for (const [index, [item, child]] of zip(node.items, childVisits(visit)).entries()) {
    const path = child.place.path;
    const own = commented(item);
    add(out, path, 'before', join(index === 0 ? lead : undefined, own.commentBefore));
    add(out, path, 'after', own.comment);
    collect(out, item, child, false);
  }
}

/**
 * Comments inside a collection. A collection's own leading comment precedes its first child, except for a sequence
 * item, whose leading comment precedes the item itself.
 */
function collect(out: Collected, node: unknown, visit: Visit, ownLead: boolean): void {
  const lead = ownLead ? commented(node).commentBefore : undefined;
  collectMap(out, node, visit, lead);
  collectSeq(out, node, visit, lead);
}

/** The comments of a file text whose strict parse gave `value` (members in the text's order). */
export function readComments(text: string, value: Json, root: RootKind): CommentMap {
  // the strict parse already refused repeated keys; the library's own check is quadratic in the size of a map
  const document = parseDocument(stripHeader(text), { version: '1.2', uniqueKeys: false });
  const out: Collected = new Map();
  const contents: unknown = document.contents;
  const collection = isMap(contents) || isSeq(contents);
  add(out, '', 'before', join(document.commentBefore, collection ? undefined : commented(contents).commentBefore));
  add(out, '', 'after', join(commented(contents).comment, document.comment));
  collect(out, contents, { place: rootPlace(root), context: ROOT_CONTEXTS[root], value }, true);
  return out;
}

function attachMap(node: unknown, visit: Visit, comments: CommentMap): void {
  if (!isMap(node)) return;
  for (const [pair, child] of zip(node.items, childVisits(visit))) {
    const slots = comments.get(child.place.path) ?? {};
    const key = commented(pair.key);
    key.commentBefore = slots.before ?? null;
    key.comment = slots.key ?? null;
    commented(pair.value).comment = slots.after ?? null;
    attach(pair.value, child, comments);
  }
}

function attachSeq(node: unknown, visit: Visit, comments: CommentMap): void {
  if (!isSeq(node)) return;
  for (const [item, child] of zip(node.items, childVisits(visit))) {
    const slots = comments.get(child.place.path) ?? {};
    const own = commented(item);
    own.commentBefore = slots.before ?? null;
    own.comment = slots.after ?? null;
    attach(item, child, comments);
  }
}

function attach(node: unknown, visit: Visit, comments: CommentMap): void {
  attachMap(node, visit, comments);
  attachSeq(node, visit, comments);
}

/**
 * A document of `value` with the comments placed on their nodes (members in the value's order). Built with the
 * serializer's node options: a node the value holds twice is written twice, never as an anchor and alias.
 */
export function commentedDocument(value: Json, root: RootKind, comments: CommentMap): Document {
  const document = new Document(value, { version: '1.2', ...NODE_OPTIONS });
  const contents = commented(document.contents);
  const slots = comments.get('') ?? {};
  contents.commentBefore = slots.before ?? null;
  contents.comment = slots.after ?? null;
  attach(document.contents, { place: rootPlace(root), context: ROOT_CONTEXTS[root], value }, comments);
  return document;
}

/** A comment slot both sides changed with overlapping lines. */
export interface CommentClash {
  readonly path: string;
  readonly slot: CommentSlot;
  readonly values: { readonly base?: string; readonly current?: string; readonly incoming?: string };
}

export interface CommentMergeInput {
  readonly base: CommentMap;
  readonly current: CommentMap;
  readonly incoming: CommentMap;
  /** Identity paths of the merged value: comments of other nodes are dropped with their nodes */
  readonly present: ReadonlySet<string>;
  /** Records an overlap (MG-007) and says which side's comment the variant takes */
  readonly resolve: (clash: CommentClash) => 'base' | 'current' | 'incoming';
  /** Records a clean line merge of both sides' edits (MG-011) */
  readonly merged: (path: string) => void;
}

function slotText(comments: CommentMap, path: string, slot: CommentSlot): string | undefined {
  return comments.get(path)?.[slot];
}

function lineMerged(input: CommentMergeInput, path: string, values: CommentClash['values']): string | undefined {
  const { base = '', current = '', incoming = '' } = values;
  const text = mergeText(base, current, incoming);
  if (text !== undefined) input.merged(path);
  return text;
}

function mergeSlot(input: CommentMergeInput, path: string, slot: CommentSlot): string | undefined {
  const values = {
    ...optional('base', slotText(input.base, path, slot)),
    ...optional('current', slotText(input.current, path, slot)),
    ...optional('incoming', slotText(input.incoming, path, slot)),
  };
  const { base, current, incoming } = values;
  if (current === incoming || incoming === base) return current;
  if (current === base) return incoming;
  return lineMerged(input, path, values) ?? values[input.resolve({ path, slot, values })];
}

/** The merged comments of the nodes present in the merged value. */
export function mergeComments(input: CommentMergeInput): CommentMap {
  const out: Collected = new Map();
  const paths = new Set([...input.current.keys(), ...input.incoming.keys(), ...input.base.keys()]);
  for (const path of paths) {
    if (!input.present.has(path)) continue;
    for (const slot of COMMENT_SLOTS) add(out, path, slot, mergeSlot(input, path, slot));
  }
  return out;
}
