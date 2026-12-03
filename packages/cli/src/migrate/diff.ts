/**
 * Content differences as change lists (MCD §7.1 table): the changes that turn one content into another, at the deepest
 * node where the two sides differ, on identity paths (AD §6.3). Applying the lists (`rename`, `remove`, `update`,
 * `add`) to the first content gives the second in canonical form: where an insertion position cannot be expressed by
 * an identity (an ordered map or a protected sequence whose order changed), the node is updated as a whole. Apply writes
 * history entries with it when the migration's own group cannot be replayed as one entry, so they replay exactly.
 * Capture diffs with `positions: 'append'` (MCD §7.1, D2): the member order of a map is not recorded (a member inserted
 * mid-map is a per-key `add` that apply appends; members that only moved are no change), and a member inserted between
 * kept members of a keyed array is an `add` too; only keyed-array members that moved relative to each other still
 * update the array as a whole.
 */
import { childContext, nodeKind, type Context } from '../oas/index.ts';
import { addressingOf, formatSelector, selectorFor } from '../paths/index.ts';
import type { ChangeLists, PathItem, ValueItem } from '../revision/index.ts';
import {
  canonicalJson,
  childPointer,
  deepEqualOrdered,
  getProp,
  isJsonArray,
  isJsonObject,
  sortCodePoint,
  type Json,
  type JsonArray,
  type JsonObject,
} from '../util/index.ts';

/** A key removed and a key added with the same value under one parent: probably a rename (RV-018). */
export interface RenameHint {
  readonly parent: string;
  readonly from: string;
  readonly to: string;
}

export interface ContentDiff {
  readonly lists: ChangeLists;
  /** Paths of index-addressed arrays whose reorder became one update (MN-006) */
  readonly reorders: readonly string[];
  /**
   * Paths of ordered maps and keyed arrays updated as a whole: a reorder no add expresses, or (with `positions: 'exact'`)
   * an insertion position (MN-006 `moved`)
   */
  readonly wholeNodes: readonly string[];
  readonly renames: readonly RenameHint[];
}

/** `exact` (default): applying the lists gives the member order of `after`; `append`: insertion positions are dropped. */
export interface DiffOptions {
  readonly positions?: 'exact' | 'append';
}

interface Acc {
  readonly append: boolean;
  readonly remove: PathItem[];
  readonly update: ValueItem[];
  readonly add: ValueItem[];
  readonly reorders: string[];
  readonly wholeNodes: string[];
  readonly renames: RenameHint[];
}

function renameHints(node: Node, before: JsonObject, after: JsonObject, added: readonly string[]): RenameHint[] {
  const removed = Object.keys(before).filter((key) => getProp(after, key) === undefined);
  return removed.flatMap((from) => {
    const to = added.find((key) => same(at(before, from), at(after, key)));
    return to === undefined ? [] : [{ parent: node.path, from, to }];
  });
}

interface Node {
  readonly path: string;
  readonly context: Context;
}

function same(a: Json, b: Json): boolean {
  return deepEqualOrdered(a, b);
}

/** Whether member order of a node is written as authored (`properties`, opaque values). */
function orderMatters(node: Node, value: Json): boolean {
  const kind = nodeKind(node.context, value);
  return kind === 'ordered-map' || kind === 'opaque' || kind === 'protected-sequence' || kind === 'keyed-array';
}

function at(object: JsonObject, key: string): Json {
  /* v8 ignore next -- called with keys of the object */
  return getProp(object, key) ?? null;
}

function child(node: Node, key: string | number, value: Json): Node {
  return { path: childPointer(node.path, key), context: childContext(node.context, key, value) };
}

/**
 * Whether the members of `after` are not in the order the lists give (kept members first, in their order, then the
 * added ones): with `append` (keyed arrays), only when kept members moved relative to each other.
 */
function outOfOrder(acc: Acc, kept: readonly string[], after: readonly string[]): boolean {
  const keptSet = new Set(kept);
  if (acc.append) return after.filter((id) => keptSet.has(id)).join('\u0000') !== kept.join('\u0000');
  const added = after.filter((id) => !keptSet.has(id));
  return [...kept, ...added].join('\u0000') !== after.join('\u0000');
}

function objectDiff(node: Node, before: JsonObject, after: JsonObject, acc: Acc): void {
  const added = Object.keys(after).filter((key) => getProp(before, key) === undefined);
  const kept = Object.keys(before).filter((key) => getProp(after, key) !== undefined);
  acc.renames.push(...renameHints(node, before, after, added));
  // capture (`append`) does not record the member order of a map: positions are dropped, apply appends new members
  if (!acc.append && orderMatters(node, after) && outOfOrder(acc, kept, Object.keys(after))) {
    acc.update.push({ path: node.path, value: after });
    acc.wholeNodes.push(node.path);
    return;
  }
  const removed = Object.keys(before).filter((key) => getProp(after, key) === undefined);
  for (const key of removed) acc.remove.push({ path: childPointer(node.path, key) });
  for (const key of kept) diffNode(child(node, key, at(after, key)), at(before, key), at(after, key), acc);
  for (const key of added) acc.add.push({ path: childPointer(node.path, key), value: at(after, key) });
}

/** Identity segments of the elements, or `undefined` when an element has none or two share one. */
function identities(node: Node, array: JsonArray): string[] | undefined {
  const texts: string[] = [];
  for (const [index, element] of array.entries()) {
    const segment = selectorFor(node.context, element, index);
    if (segment === undefined || segment.kind === 'index') return undefined;
    texts.push(formatSelector(segment));
  }
  return new Set(texts).size === texts.length ? texts : undefined;
}

function elementAt(array: JsonArray, index: number): Json {
  /* v8 ignore next -- called with indexes of the array */
  return array[index] ?? null;
}

function keyedDiff(
  node: Node,
  arrays: { before: JsonArray; after: JsonArray },
  ids: { a: string[]; b: string[] },
  acc: Acc,
): void {
  const { before, after } = arrays;
  const inAfter = new Set(ids.b);
  const inBefore = new Set(ids.a);
  const kept = ids.a.filter((id) => inAfter.has(id));
  const added = ids.b.filter((id) => !inBefore.has(id));
  if (node.context.kind !== 'set' && outOfOrder(acc, kept, ids.b)) {
    acc.update.push({ path: node.path, value: after });
    acc.wholeNodes.push(node.path);
    return;
  }
  for (const id of ids.a.filter((item) => !inAfter.has(item))) acc.remove.push({ path: childPointer(node.path, id) });
  for (const [index, id] of ids.b.entries())
    if (inBefore.has(id)) {
      const right = elementAt(after, index);
      diffNode(
        { path: childPointer(node.path, id), context: childContext(node.context, index, right) },
        elementAt(before, ids.a.indexOf(id)),
        right,
        acc,
      );
    }
  for (const id of added)
    acc.add.push({ path: childPointer(node.path, '-'), value: elementAt(after, ids.b.indexOf(id)) });
}

function sortedTexts(array: JsonArray): string {
  return sortCodePoint(array.map((item) => canonicalJson(item))).join('\u0000');
}

function sameLengthDiff(node: Node, before: JsonArray, after: JsonArray, acc: Acc): void {
  if (sortedTexts(before) === sortedTexts(after)) {
    acc.update.push({ path: node.path, value: after });
    acc.reorders.push(node.path);
    return;
  }
  for (const [index, right] of after.entries())
    diffNode(child(node, index, right), elementAt(before, index), right, acc);
}

function positionalDiff(node: Node, before: JsonArray, after: JsonArray, acc: Acc): void {
  if (before.length === after.length) {
    sameLengthDiff(node, before, after, acc);
    return;
  }
  const shorter = before.length < after.length ? before : after;
  const longer = shorter === before ? after : before;
  if (!shorter.every((item, index) => same(item, elementAt(longer, index)))) {
    acc.update.push({ path: node.path, value: after });
    return;
  }
  for (const item of after.slice(before.length)) acc.add.push({ path: childPointer(node.path, '-'), value: item });
  for (let index = before.length - 1; index >= after.length; index--)
    acc.remove.push({ path: childPointer(node.path, index) });
}

function arrayDiff(node: Node, before: JsonArray, after: JsonArray, acc: Acc): void {
  if (addressingOf(node.context).kind === 'index') {
    positionalDiff(node, before, after, acc);
    return;
  }
  const a = identities(node, before);
  const b = identities(node, after);
  if (a === undefined || b === undefined) acc.update.push({ path: node.path, value: after });
  else keyedDiff(node, { before, after }, { a, b }, acc);
}

function diffNode(node: Node, before: Json, after: Json, acc: Acc): void {
  if (same(before, after)) return;
  const opaque = node.context.kind === 'opaque';
  if (!opaque && isJsonObject(before) && isJsonObject(after)) objectDiff(node, before, after, acc);
  else if (!opaque && isJsonArray(before) && isJsonArray(after)) arrayDiff(node, before, after, acc);
  else acc.update.push({ path: node.path, value: after });
}

/** The change lists that turn `before` into `after` (both contents in `context`). */
export function diffContent(before: Json, after: Json, context: Context, options: DiffOptions = {}): ContentDiff {
  const append = options.positions === 'append';
  const acc: Acc = { append, remove: [], update: [], add: [], reorders: [], wholeNodes: [], renames: [] };
  diffNode({ path: '', context }, before, after, acc);
  const lists: ChangeLists = {
    ...(acc.remove.length > 0 ? { remove: acc.remove } : {}),
    ...(acc.update.length > 0 ? { update: acc.update } : {}),
    ...(acc.add.length > 0 ? { add: acc.add } : {}),
  };
  return { lists, reorders: acc.reorders, wholeNodes: acc.wholeNodes, renames: acc.renames };
}
