/**
 * Order of a merged sequence or ordered map (AD §12.2 step 4): sequence diff3 by identity. The members every side kept
 * follow the order one side changed (both changed it differently: a reorder conflict, MG-006, decided by the caller);
 * members a side inserted stay after the member they followed on that side, `current` first when both sides inserted
 * at the same place (an MG-011 event).
 */
import type { Side } from './types.ts';

export type Entry<T> = readonly [string, T];

export interface OrderInput<T> {
  readonly base: readonly string[];
  readonly current: readonly string[];
  readonly incoming: readonly string[];
  /** The merged members by id */
  readonly kept: ReadonlyMap<string, T>;
  /** Decides a conflicting reorder of the common members: the side whose order wins */
  readonly onReorder: () => Side;
}

export interface Collision {
  readonly current: readonly string[];
  readonly incoming: readonly string[];
}

export interface OrderResult<T> {
  readonly order: readonly Entry<T>[];
  /** Insertions both sides made at the same place */
  readonly collisions: readonly Collision[];
}

const START = '\u0000start';

/** The entries of the ids found in a map, in the order of the ids. */
function lookup<T>(ids: readonly string[], map: ReadonlyMap<string, T>): Entry<T>[] {
  return ids.flatMap((id) => {
    const value = map.get(id);
    return value === undefined ? [] : [[id, value] as const];
  });
}

function sameOrder<T>(a: readonly Entry<T>[], b: readonly Entry<T>[]): boolean {
  const ids = (entries: readonly Entry<T>[]): string => JSON.stringify(entries.map(([id]) => id));
  return ids(a) === ids(b);
}

function commonOrder<T>(input: OrderInput<T>, common: ReadonlyMap<string, T>): readonly Entry<T>[] {
  const base = lookup(input.base, common);
  const current = lookup(input.current, common);
  const incoming = lookup(input.incoming, common);
  if (sameOrder(current, base) || sameOrder(current, incoming)) return incoming;
  if (sameOrder(incoming, base)) return current;
  return { base, current, incoming }[input.onReorder()];
}

/** Kept members of one side that are not common, grouped by the common id they follow. */
function insertions<T>(
  input: OrderInput<T>,
  ids: readonly string[],
  common: ReadonlyMap<string, T>,
): Map<string, Entry<T>[]> {
  const out = new Map<string, Entry<T>[]>();
  let anchor = START;
  for (const [id, value] of lookup(ids, input.kept)) {
    if (common.has(id)) anchor = id;
    else out.set(anchor, [...(out.get(anchor) ?? []), [id, value]]);
  }
  return out;
}

interface Placer<T> {
  readonly placed: Set<string>;
  readonly baseIds: ReadonlySet<string>;
  readonly order: Entry<T>[];
  readonly collisions: Collision[];
}

function take<T>(placer: Placer<T>, group: ReadonlyMap<string, readonly Entry<T>[]>, anchor: string): Entry<T>[] {
  const entries = (group.get(anchor) ?? []).filter(([id]) => !placer.placed.has(id));
  for (const [id] of entries) placer.placed.add(id);
  return entries;
}

function added<T>(placer: Placer<T>, entries: readonly Entry<T>[]): string[] {
  return entries.flatMap(([id]) => (placer.baseIds.has(id) ? [] : [id]));
}

/** The merged order of the kept members. */
export function mergeOrder<T>(input: OrderInput<T>): OrderResult<T> {
  const sides = [input.current, input.incoming].map((ids) => new Set(ids));
  const common = new Map(lookup(input.base, input.kept).filter(([id]) => sides.every((side) => side.has(id))));
  const fromCurrent = insertions(input, input.current, common);
  const fromIncoming = insertions(input, input.incoming, common);
  const fromBase = insertions(input, input.base, common);
  const placer: Placer<T> = { placed: new Set(), baseIds: new Set(input.base), order: [], collisions: [] };
  const place = (anchor: string): void => {
    const current = take(placer, fromCurrent, anchor);
    const incoming = take(placer, fromIncoming, anchor);
    const collision = { current: added(placer, current), incoming: added(placer, incoming) };
    if (collision.current.length > 0 && collision.incoming.length > 0) placer.collisions.push(collision);
    placer.order.push(...current, ...incoming, ...take(placer, fromBase, anchor));
  };
  place(START);
  for (const entry of commonOrder(input, common)) {
    placer.order.push(entry);
    place(entry[0]);
  }
  return { order: placer.order, collisions: placer.collisions };
}
