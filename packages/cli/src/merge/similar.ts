/**
 * Equality and similarity of values (AD §12.2 step 3). Equality is hash-consed: every subtree gets a small number
 * once, so comparing two nodes is constant time after one pass (key order counts: values are already in canonical
 * order). Similarity is the Jaccard index of (leaf path, value) pairs; removed and added elements of one array with
 * similarity ≥ 0.6 are paired as one edited element.
 */
import {
  canonicalJson,
  escapeSegment,
  getProp,
  isJsonArray,
  isJsonObject,
  zip,
  type Json,
  type JsonArray,
} from '../util/index.ts';

export interface Equality {
  /** Structural equality; an absent node equals only an absent node */
  readonly eq: (a: Json | undefined, b: Json | undefined) => boolean;
}

/** A fresh equality table (one per file merge). */
export function createEquality(): Equality {
  const ids = new WeakMap<object, number>();
  const table = new Map<string, number>();
  const intern = (key: string): number => {
    const known = table.get(key);
    if (known !== undefined) return known;
    table.set(key, table.size + 1);
    return table.size;
  };
  const id = (value: Json): number => {
    if (value === null || typeof value !== 'object') return intern(`${typeof value}:${String(value)}`);
    const known = ids.get(value);
    if (known !== undefined) return known;
    const key = isJsonArray(value)
      ? `a${value.map(id).join(',')}`
      : `o${Object.entries(value)
          .map(([member, item]) => `${member.length}:${member}${id(item)}`)
          .join(',')}`;
    const fresh = intern(key);
    ids.set(value, fresh);
    return fresh;
  };
  return { eq: (a, b) => a === b || (a !== undefined && b !== undefined && id(a) === id(b)) };
}

function leaves(value: Json, prefix: string, out: Set<string>): void {
  if (isJsonArray(value) || isJsonObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) out.add(`${prefix}=${canonicalJson(value)}`);
    for (const [key, item] of entries) leaves(item, `${prefix}/${escapeSegment(key)}`, out);
    return;
  }
  out.add(`${prefix}=${canonicalJson(value)}`);
}

/** |L(a) ∩ L(b)| / |L(a) ∪ L(b)| over leaf paths with their values. */
export function similarity(a: Json, b: Json): number {
  const left = new Set<string>();
  const right = new Set<string>();
  leaves(a, '', left);
  leaves(b, '', right);
  const shared = [...left].filter((leaf) => right.has(leaf)).length;
  return shared / (left.size + right.size - shared);
}

export const PAIRING_THRESHOLD = 0.6;
/** Candidate pairs examined at most per array side (larger rewrites are not paired). */
export const PAIRING_LIMIT = 4096;

export interface Pairing {
  readonly base: number;
  readonly side: number;
  readonly baseId: string;
  readonly sideId: string;
  readonly score: number;
}

export interface PairingInput {
  /** Keyed arrays pair elements with the same `in`; sequences elements between the same matched neighbours */
  readonly keyed: boolean;
  readonly baseIds: readonly string[];
  readonly base: JsonArray;
  readonly sideIds: readonly string[];
  readonly side: JsonArray;
}

/** The matched neighbours of an unmatched element: the previous and next ids that the other array also has. */
function gap(ids: readonly string[], other: ReadonlySet<string>, index: number): string {
  const previous = ids.slice(0, index).findLast((id) => other.has(id)) ?? '^';
  const next = ids.slice(index + 1).find((id) => other.has(id)) ?? '$';
  return `${previous}\u0000${next}`;
}

interface Slot {
  readonly index: number;
  readonly id: string;
  readonly value: Json;
  /** `in` of a parameter (keyed arrays) or the matched neighbours (sequences) */
  readonly group: string;
}

function groupOf(keyed: boolean, value: Json, neighbours: () => string): string {
  if (!keyed) return neighbours();
  const location = isJsonObject(value) ? getProp(value, 'in') : undefined;
  return canonicalJson(location ?? null);
}

function unmatched(keyed: boolean, ids: readonly string[], values: JsonArray, other: ReadonlySet<string>): Slot[] {
  return zip(values, ids).flatMap(([value, id], index) =>
    other.has(id) ? [] : [{ index, id, value, group: groupOf(keyed, value, () => gap(ids, other, index)) }],
  );
}

function candidates(removed: readonly Slot[], added: readonly Slot[]): Pairing[] {
  const out: Pairing[] = [];
  for (const base of removed) {
    for (const side of added) {
      if (base.group !== side.group) continue;
      const score = similarity(base.value, side.value);
      if (score >= PAIRING_THRESHOLD)
        out.push({ base: base.index, side: side.index, baseId: base.id, sideId: side.id, score });
    }
  }
  return out;
}

/**
 * Pairs removed base elements with added side elements (greedy by score, then base position, then side position).
 */
export function pairElements(input: PairingInput): Pairing[] {
  const removed = unmatched(input.keyed, input.baseIds, input.base, new Set(input.sideIds));
  const added = unmatched(input.keyed, input.sideIds, input.side, new Set(input.baseIds));
  if (removed.length * added.length > PAIRING_LIMIT) return [];
  const sorted = candidates(removed, added).sort((x, y) => y.score - x.score || x.base - y.base || x.side - y.side);
  const usedBase = new Set<number>();
  const usedSide = new Set<number>();
  return sorted.filter((pair) => {
    if (usedBase.has(pair.base) || usedSide.has(pair.side)) return false;
    usedBase.add(pair.base);
    usedSide.add(pair.side);
    return true;
  });
}
