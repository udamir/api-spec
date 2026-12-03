/**
 * The first difference of two model nodes (AD §8.6: a failed gate reports "the first differing pointer on both
 * sides"): both DAGs are descended in parallel along children whose hashes differ. A child present on one side only is
 * reported with the parent on the other side. Inside reference cycles members are paired by definition pointer (or by
 * canonical index for renamed copies), and `$cycle` leaves are equal when they target paired members, so a renumbering
 * of a cycle table is never reported instead of the real change.
 */
import { childPointer, getAtPointer, getProp, isJsonObject, isString, type Json } from '../util/index.ts';
import type { ModelEntry, ModelNode, SccTable } from './node.ts';

export interface PointerPair {
  readonly before: string;
  readonly after: string;
}

/** The source documents, so pointers through shared (hash-consed) nodes name the position, not the first copy. */
export interface SourceDocs {
  readonly before?: Json;
  readonly after?: Json;
}

interface At {
  readonly node: ModelNode;
  readonly pointer: string;
}

interface Walk {
  readonly docs: SourceDocs;
  /** Pairing of cycle members (before index → after index) inside the current cycle tables */
  readonly pairing?: ReadonlyMap<number, number>;
}

type Side = 'before' | 'after';

/** Pairs the members of two cycle tables: by definition pointer when both have the same pointers, else by index. */
export function pairCycleMembers(before: SccTable, after: SccTable): ReadonlyMap<number, number> {
  const afterBySrc = new Map(after.members.map((member, index) => [member.src, index]));
  const bySrc =
    before.members.length === after.members.length && before.members.every((member) => afterBySrc.has(member.src));
  const pairs = before.members.map((member, index) => [index, bySrc ? afterBySrc.get(member.src) : index] as const);
  return new Map(
    pairs.filter(
      (entry): entry is readonly [number, number] => entry[1] !== undefined && entry[1] < after.members.length,
    ),
  );
}

/** The pointer of a child: its position when the document has a non-reference value there, else its `src`. */
function childAt(walk: Walk, side: Side, parent: At, entry: readonly [string | number, ModelNode]): At {
  const [key, node] = entry;
  const doc = walk.docs[side];
  if (key === '$ref') return { node, pointer: childPointer(parent.pointer, key) };
  if (doc === undefined) return { node, pointer: node.src };
  const pointer = childPointer(parent.pointer, key);
  const value = getAtPointer(doc, pointer);
  const reference = isJsonObject(value) && isString(getProp(value, '$ref'));
  return { node, pointer: value === undefined || reference ? node.src : pointer };
}

function here(before: At, after: At): PointerPair {
  return { before: before.pointer, after: after.pointer };
}

/** Where the walk ends without finding a deeper difference: here outside cycles, nothing inside (the pair is equal). */
function settle(before: At, after: At, walk: Walk): PointerPair | undefined {
  return walk.pairing === undefined ? here(before, after) : undefined;
}

interface CycleWalk {
  readonly before: At;
  readonly after: At;
  readonly tables: readonly [SccTable, SccTable];
  readonly walk: Walk;
}

/** The before members in walk order: the entered member first, then the others by index. */
function walkOrder(table: SccTable): readonly (readonly [number, ModelNode])[] {
  const entries = [...table.members.entries()];
  return [...entries.filter(([index]) => index === table.index), ...entries.filter(([index]) => index !== table.index)];
}

function memberDifference(
  cycle: CycleWalk,
  member: readonly [number, ModelNode],
  paired: number | undefined,
): PointerPair | undefined {
  const [b, a] = cycle.tables;
  const [index, node] = member;
  const own = index === b.index;
  const x: At = { node, pointer: own ? cycle.before.pointer : node.src };
  const other = paired === undefined ? undefined : a.members[paired];
  if (other === undefined) return { before: x.pointer, after: cycle.after.pointer };
  const y: At = { node: other, pointer: own ? cycle.after.pointer : other.src };
  return difference(x, y, cycle.walk);
}

function cycleMembers(cycle: CycleWalk): PointerPair | undefined {
  const [b, a] = cycle.tables;
  const pairing = pairCycleMembers(b, a);
  const walk: Walk = { ...cycle.walk, pairing };
  const order = walkOrder(b).map(
    (member) => [member, member[0] === b.index ? a.index : pairing.get(member[0])] as const,
  );
  for (const [member, paired] of order) {
    const found = memberDifference({ ...cycle, walk }, member, paired);
    if (found !== undefined) return found;
  }
  const seen = new Set(order.map(([, paired]) => paired));
  const extra = a.members.find((_, index) => !seen.has(index));
  return extra === undefined ? undefined : { before: cycle.before.pointer, after: extra.src };
}

function protectedOrder(
  before: At,
  b: readonly ModelEntry[],
  after: At,
  a: readonly ModelEntry[],
): PointerPair | undefined {
  const keys = new Set([...b, ...a].map(([key]) => key));
  if (b.length !== a.length || keys.size !== b.length) return undefined;
  const moved = b.flatMap(([key], index) => {
    const other = a[index];
    return other === undefined || other[0] === key
      ? []
      : [{ before: childPointer(before.pointer, key), after: childPointer(after.pointer, other[0]) }];
  });
  return moved[0];
}

function entriesOf(node: ModelNode): readonly ModelEntry[] {
  return node.t === 'map' || node.t === 'omap' ? node.entries : [];
}

function itemsOf(node: ModelNode): readonly ModelNode[] {
  return node.t === 'seq' || node.t === 'set' ? node.items : [];
}

function memberDifferences(before: At, after: At, walk: Walk): PointerPair | undefined {
  const a = entriesOf(after.node);
  const afterByKey = new Map(a);
  for (const entry of entriesOf(before.node)) {
    const other = afterByKey.get(entry[0]);
    const from = childAt(walk, 'before', before, entry);
    if (other === undefined) return { before: from.pointer, after: after.pointer };
    const found =
      other.hash === entry[1].hash
        ? undefined
        : difference(from, childAt(walk, 'after', after, [entry[0], other]), walk);
    if (found !== undefined) return found;
  }
  const beforeKeys = new Set(entriesOf(before.node).map(([key]) => key));
  const added = a.find(([key]) => !beforeKeys.has(key));
  return added === undefined
    ? undefined
    : { before: before.pointer, after: childAt(walk, 'after', after, added).pointer };
}

function mapDifference(before: At, after: At, walk: Walk): PointerPair | undefined {
  const moved =
    before.node.t === 'omap' ? protectedOrder(before, entriesOf(before.node), after, entriesOf(after.node)) : undefined;
  return moved ?? memberDifferences(before, after, walk) ?? settle(before, after, walk);
}

/** The items a list comparison walks: all items of a sequence, only the unmatched items of a set. */
function unmatched(node: ModelNode, other: ModelNode): readonly ModelNode[] {
  if (node.t !== 'set') return itemsOf(node);
  const hashes = new Set(itemsOf(other).map((item) => item.hash));
  return itemsOf(node).filter((item) => !hashes.has(item.hash));
}

function listDifference(before: At, after: At, walk: Walk): PointerPair | undefined {
  const set = before.node.t === 'set';
  const b = unmatched(before.node, after.node);
  const a = unmatched(after.node, before.node);
  const position = (side: Side, parent: At, index: number, node: ModelNode): At =>
    set ? { node, pointer: node.src } : childAt(walk, side, parent, [index, node]);
  for (let index = 0; index < Math.max(b.length, a.length); index++) {
    const x = b[index];
    const y = a[index];
    if (x === undefined || y === undefined)
      return {
        before: x === undefined ? before.pointer : position('before', before, index, x).pointer,
        after: y === undefined ? after.pointer : position('after', after, index, y).pointer,
      };
    const found = difference(position('before', before, index, x), position('after', after, index, y), walk);
    if (found !== undefined) return found;
  }
  return settle(before, after, walk);
}

function cycleReference(before: At, after: At, walk: Walk): PointerPair | undefined {
  const b = before.node;
  const a = after.node;
  const same = b.t === 'cycle' && a.t === 'cycle' && walk.pairing?.get(b.n) === a.n;
  return same ? undefined : here(before, after);
}

function shapeDifference(before: At, after: At, walk: Walk): PointerPair | undefined {
  const { node: b } = before;
  const { node: a } = after;
  if (b.t === 'cycle' || b.t !== a.t) return cycleReference(before, after, walk);
  if (b.t === 'map' || b.t === 'omap') return mapDifference(before, after, walk);
  return b.t === 'seq' || b.t === 'set' ? listDifference(before, after, walk) : here(before, after);
}

function difference(before: At, after: At, walk: Walk): PointerPair | undefined {
  if (before.node.hash === after.node.hash) return undefined;
  const tables =
    before.node.scc !== undefined && after.node.scc !== undefined
      ? ([before.node.scc, after.node.scc] as const)
      : undefined;
  return tables === undefined ? shapeDifference(before, after, walk) : cycleMembers({ before, after, tables, walk });
}

/** The first differing source pointer on each side, or `undefined` when the nodes are equal. */
export function firstDifference(before: ModelNode, after: ModelNode, docs: SourceDocs = {}): PointerPair | undefined {
  if (before.hash === after.hash) return undefined;
  const found = difference({ node: before, pointer: before.src }, { node: after, pointer: after.src }, { docs });
  return found ?? { before: before.src, after: after.src };
}
