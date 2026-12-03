/**
 * Replaced list elements (AD §12.7 MG-001, MG-002). An element without a natural key is identified by its structural
 * hash, so an edit too small to be paired (similarity < 0.6) shows as a removal plus an insertion. When both sides
 * removed a base element, what each side inserted in its place (between the same elements all three versions keep)
 * is that side's decision for it: different insertions are one side's edit against the other's removal (MG-002) or two
 * different edits (MG-001), never two independent insertions to keep both of.
 */
import type { Json } from '../util/index.ts';

/** An element of a list by its identity. */
export type Element = readonly [string, Json];

export interface ReplacementInput {
  readonly base: readonly Element[];
  readonly current: readonly Element[];
  readonly incoming: readonly Element[];
}

/** One contested place: the base elements both sides removed and what each side inserted there. */
export interface Replacement {
  readonly removed: readonly [Element, ...Element[]];
  readonly current: readonly Element[];
  readonly incoming: readonly Element[];
}

const START = '\u0000';

/** The elements of a list that are not anchors, grouped by the anchor before them (`START` at the head). */
function segments(elements: readonly Element[], anchors: ReadonlySet<string>): Map<string, Element[]> {
  const out = new Map<string, Element[]>();
  let key = START;
  for (const element of elements) {
    if (anchors.has(element[0])) key = element[0];
    else out.set(key, [...(out.get(key) ?? []), element]);
  }
  return out;
}

function sameMembers(a: readonly Element[], b: readonly Element[]): boolean {
  const ids = new Set(a.map(([id]) => id));
  return a.length === b.length && b.every(([id]) => ids.has(id));
}

function idsOf(elements: readonly Element[]): Set<string> {
  return new Set(elements.map(([id]) => id));
}

/** Every place where both sides removed base elements and inserted different elements (one side possibly none). */
export function replacements(input: ReplacementInput): Replacement[] {
  const current = idsOf(input.current);
  const incoming = idsOf(input.incoming);
  const base = idsOf(input.base);
  const anchors = new Set([...base].filter((id) => current.has(id) && incoming.has(id)));
  const sides = { current: segments(input.current, anchors), incoming: segments(input.incoming, anchors) };
  const added = (side: Map<string, Element[]>, key: string): Element[] =>
    (side.get(key) ?? []).filter(([id]) => !base.has(id));
  const out: Replacement[] = [];
  for (const [key, segment] of segments(input.base, anchors)) {
    const [first, ...rest] = segment.filter(([id]) => !current.has(id) && !incoming.has(id));
    if (first === undefined) continue;
    const removed: Replacement['removed'] = [first, ...rest];
    const replacement = { removed, current: added(sides.current, key), incoming: added(sides.incoming, key) };
    if (!sameMembers(replacement.current, replacement.incoming)) out.push(replacement);
  }
  return out;
}
