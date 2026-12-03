/**
 * The three-way merge of one file's values (AD §12.2 step 4). For every node: one side changed it → taken; both made
 * the same change → once; otherwise by shape: maps key by key (new keys from both sides; in `properties` at their
 * authored positions, `current` first), keyed arrays and sequences element by element by identity with sequence
 * diff3 for the order, sets member by member, text fields by line diff3, scalars and opaque values whole. What cannot
 * be combined is a conflict, decided by the run's policy: the variants `current`, `base` and `incoming` of one merge
 * differ only at the conflicts, which is what the markers show; the inner driver decides every conflict for the base.
 */
import type { Context, RootKind } from '../oas/index.ts';
import {
  childPointer,
  getProp,
  objectFromEntries,
  optional,
  zip,
  type Json,
  type JsonArray,
  type JsonObject,
} from '../util/index.ts';
import { isDerivedUnit, isVersionClash } from './derived.ts';
import { renameToBase } from './identity.ts';
import type { LinkedIndex, LinkedPair } from './linked.ts';
import { mergeOrder, type Collision } from './order.ts';
import {
  childPlace,
  commonShape,
  elementIds,
  elementPlace,
  itemsOf,
  memberSegment,
  membersOf,
  nodeAt,
  textOf,
  type Place,
  type Shape,
  type Triple,
} from './places.ts';
import { replacements, type Element, type Replacement } from './replaced.ts';
import type { Equality, Pairing } from './similar.ts';
import { mergeText } from './text.ts';
import type { Conflict, ConflictRule, MergeEvent, Policy, Side } from './types.ts';

/** State of one merge run. */
export interface Run {
  readonly policy: Policy;
  readonly root: RootKind;
  readonly eq: Equality['eq'];
  readonly links: LinkedIndex;
  /** The whole file on each side (linked-pair conflicts record their container's values) */
  readonly whole: Triple;
  readonly conflicts: Conflict[];
  readonly events: MergeEvent[];
  readonly decided: Map<string, Side>;
}

export interface RunInput {
  readonly policy: Policy;
  readonly root: RootKind;
  readonly eq: Equality['eq'];
  readonly whole: Triple;
  readonly links: LinkedIndex;
}

export function createRun(input: RunInput): Run {
  return { ...input, conflicts: [], events: [], decided: new Map() };
}

/** The values of a node on the sides where it exists. */
export function sideValues(triple: Triple): Conflict['values'] {
  return {
    ...optional('base', triple.base),
    ...optional('current', triple.current),
    ...optional('incoming', triple.incoming),
  };
}

/** Records a conflict (once per rule and path) and returns the side the run's policy takes. */
export function decide(run: Run, conflict: Conflict): Side {
  const key = `${conflict.rule}\u0000${conflict.path}`;
  const known = run.decided.get(key);
  if (known !== undefined) return known;
  const side = run.policy === 'inner' ? 'base' : run.policy;
  run.conflicts.push(conflict);
  run.decided.set(key, side);
  return side;
}

interface ConflictSpec {
  readonly rule: ConflictRule;
  readonly derived: boolean;
}

function conflictAt(run: Run, place: Place, triple: Triple, spec: ConflictSpec): Json | undefined {
  const side = decide(run, { ...spec, path: place.path, anchor: place.path, values: sideValues(triple) });
  return triple[side];
}

function decideLinked(run: Run, pair: LinkedPair): Side {
  const at = (side: Json | undefined): Json | undefined => nodeAt(side, run.root, pair.container);
  return decide(run, {
    rule: 'MG-013',
    path: pair.container,
    anchor: pair.container,
    values: sideValues({ base: at(run.whole.base), current: at(run.whole.current), incoming: at(run.whole.incoming) }),
    derived: false,
    nodes: pair.nodes,
    detail: pair.kind,
  });
}

/** The value when at most one side changed the node, or `undefined` when both changed it differently. */
function settle(eq: Equality['eq'], triple: Triple): { readonly value: Json | undefined } | undefined {
  const { base, current, incoming } = triple;
  if (eq(current, incoming) || eq(incoming, base)) return { value: current };
  return eq(current, base) ? { value: incoming } : undefined;
}

/** A linked pair below the node: descend even when one side kept the node, so the pair is decided as one. */
function mustDescend(run: Run, place: Place, triple: Triple): boolean {
  const { base, current, incoming } = triple;
  const present = base !== undefined && current !== undefined && incoming !== undefined;
  return present && run.links.ancestors.has(place.path);
}

/** The merged value of a node (`undefined`: absent in the result). */
export function mergeNode(run: Run, place: Place, triple: Triple): Json | undefined {
  const pair = run.links.forced.get(place.path);
  if (pair !== undefined) return triple[decideLinked(run, pair)];
  if (!mustDescend(run, place, triple)) {
    const settled = settle(run.eq, triple);
    if (settled !== undefined) return settled.value;
  }
  return mergeChanged(run, place, triple);
}

function absenceRule(triple: Triple): ConflictRule | undefined {
  if (triple.base === undefined) return 'MG-003';
  return triple.current === undefined || triple.incoming === undefined ? 'MG-002' : undefined;
}

function mergeChanged(run: Run, place: Place, triple: Triple): Json | undefined {
  const absence = absenceRule(triple);
  if (isDerivedUnit(place)) return conflictAt(run, place, triple, { rule: absence ?? 'MG-001', derived: true });
  if (absence !== undefined) return conflictAt(run, place, triple, { rule: absence, derived: false });
  const typed = commonShape(place, triple);
  if (typed === undefined) return conflictAt(run, place, triple, { rule: 'MG-001', derived: false });
  return MERGERS[typed.shape](run, place, typed.context, triple);
}

type Merger = (run: Run, place: Place, context: Context, triple: Triple) => Json | undefined;

const mergeWhole: Merger = (run, place, _context, triple) =>
  conflictAt(run, place, triple, { rule: 'MG-001', derived: isVersionClash(triple) });

const mergeTextField: Merger = (run, place, _context, triple) => {
  const text = mergeText(textOf(triple.base), textOf(triple.current), textOf(triple.incoming));
  if (text === undefined) return conflictAt(run, place, triple, { rule: 'MG-007', derived: false });
  run.events.push({ path: place.path, detail: 'text-diff3', values: sideValues(triple) });
  return text;
};

function recordCollisions(run: Run, place: Place, collisions: readonly Collision[]): void {
  for (const collision of collisions) {
    run.events.push({
      path: place.path,
      detail: 'insertions-at-same-position',
      values: { current: collision.current, incoming: collision.incoming },
    });
  }
}

function reorderDecider(run: Run, place: Place, triple: Triple, strict: boolean): () => Side {
  return () =>
    strict
      ? decide(run, {
          rule: 'MG-006',
          path: place.path,
          anchor: place.path,
          values: sideValues(triple),
          derived: false,
        })
      : 'current';
}

const mergeMap =
  (strict: boolean | undefined): Merger =>
  (run, place, context, triple) => {
    const sides = {
      base: membersOf(triple.base),
      current: membersOf(triple.current),
      incoming: membersOf(triple.incoming),
    };
    const keys = [
      ...new Set([...Object.keys(sides.current), ...Object.keys(sides.incoming), ...Object.keys(sides.base)]),
    ];
    const kept = new Map<string, Json>();
    for (const key of keys) {
      const child = childPlace(place, context, memberSegment(place, key));
      const value = mergeNode(run, child, memberTriple(sides, key));
      if (value !== undefined) kept.set(key, value);
    }
    if (strict === undefined) return objectFromEntries(kept);
    const merged = mergeOrder({
      base: Object.keys(sides.base),
      current: Object.keys(sides.current),
      incoming: Object.keys(sides.incoming),
      kept,
      onReorder: reorderDecider(run, place, triple, strict),
    });
    recordCollisions(run, place, merged.collisions);
    return objectFromEntries(merged.order);
  };

function memberTriple(sides: Readonly<Record<Side, JsonObject>>, key: string): Triple {
  return {
    base: getProp(sides.base, key),
    current: getProp(sides.current, key),
    incoming: getProp(sides.incoming, key),
  };
}

function recordPairs(
  run: Run,
  place: Place,
  side: 'current' | 'incoming',
  found: { pairs: readonly Pairing[]; base: JsonArray; items: JsonArray },
): void {
  for (const pair of found.pairs) {
    run.events.push({
      path: childPointer(place.path, pair.baseId),
      detail: 'paired',
      side,
      values: { ...optional('base', found.base[pair.base]), ...optional(side, found.items[pair.side]) },
    });
  }
}

function valuesOf(elements: readonly Element[]): Json[] {
  return elements.map(([, value]) => value);
}

/**
 * Base elements both sides removed, with different insertions in their place: one conflict at the first removed
 * element, markers around the list. The side decided keeps its insertions; `base` keeps the removed elements.
 */
function decideReplacement(
  run: Run,
  at: { place: Place; context: Context; kept: Map<string, Json> },
  replacement: Replacement,
): void {
  const someOf = (elements: readonly Element[]): Json | undefined =>
    elements.length === 0 ? undefined : valuesOf(elements);
  const side = decide(run, {
    rule: replacement.current.length === 0 || replacement.incoming.length === 0 ? 'MG-002' : 'MG-001',
    path: elementPlace(at.place, at.context, replacement.removed[0][0]).path,
    anchor: at.place.path,
    values: sideValues({
      base: valuesOf(replacement.removed),
      current: someOf(replacement.current),
      incoming: someOf(replacement.incoming),
    }),
    derived: false,
  });
  const chosen = side === 'base' ? replacement.removed : replacement[side];
  const keep = new Set(chosen.map(([id]) => id));
  for (const [id] of [...replacement.current, ...replacement.incoming]) if (!keep.has(id)) at.kept.delete(id);
  for (const [id, value] of chosen) at.kept.set(id, value);
}

const mergeArray =
  (strict: boolean): Merger =>
  (run, place, context, triple) => {
    const base = itemsOf(triple.base);
    const current = itemsOf(triple.current);
    const incoming = itemsOf(triple.incoming);
    const baseIds = elementIds(context, place.key, base);
    const fromCurrent = renameToBase({ context, key: place.key, base, side: current });
    const fromIncoming = renameToBase({ context, key: place.key, base, side: incoming });
    recordPairs(run, place, 'current', { pairs: fromCurrent.pairs, base, items: current });
    recordPairs(run, place, 'incoming', { pairs: fromIncoming.pairs, base, items: incoming });
    const maps = [
      new Map(zip(baseIds, base)),
      new Map(zip(fromCurrent.ids, current)),
      new Map(zip(fromIncoming.ids, incoming)),
    ] as const;
    const kept = new Map<string, Json>();
    for (const id of new Set([...fromCurrent.ids, ...fromIncoming.ids, ...baseIds])) {
      const value = mergeNode(run, elementPlace(place, context, id), {
        base: maps[0].get(id),
        current: maps[1].get(id),
        incoming: maps[2].get(id),
      });
      if (value !== undefined) kept.set(id, value);
    }
    const elements = { base: [...maps[0]], current: [...maps[1]], incoming: [...maps[2]] };
    for (const replacement of replacements(elements)) decideReplacement(run, { place, context, kept }, replacement);
    const merged = mergeOrder({
      base: baseIds,
      current: fromCurrent.ids,
      incoming: fromIncoming.ids,
      kept,
      onReorder: reorderDecider(run, place, triple, strict),
    });
    recordCollisions(run, place, merged.collisions);
    return merged.order.map(([, value]) => value);
  };

/** Set members: kept unless a side removed them, added when a side added them; a linked member follows its pair. */
const mergeSet: Merger = (run, place, context, triple) => {
  const members = (value: Json | undefined): Map<string, Json> => {
    const items = itemsOf(value);
    return new Map(zip(elementIds(context, place.key, items), items));
  };
  const base = members(triple.base);
  const current = members(triple.current);
  const incoming = members(triple.incoming);
  const out: Json[] = [];
  for (const [id, value] of new Map([...base, ...incoming, ...current])) {
    const member = { base: base.get(id), current: current.get(id), incoming: incoming.get(id) };
    const pair = run.links.forced.get(elementPlace(place, context, id).path);
    const kept = pair === undefined ? keepMember(member) : member[decideLinked(run, pair)] !== undefined;
    if (kept) out.push(value);
  }
  return out;
};

function keepMember(member: Triple): boolean {
  const inCurrent = member.current !== undefined;
  const inIncoming = member.incoming !== undefined;
  return member.base === undefined ? inCurrent || inIncoming : inCurrent && inIncoming;
}

/** The inventory: an append-only list (AD §6.7): `current`'s entries, then the entries only `incoming` has. */
const mergeAppend: Merger = (_run, place, context, triple) => {
  const current = itemsOf(triple.current);
  const incoming = itemsOf(triple.incoming);
  const known = new Set(elementIds(context, place.key, current));
  const added = zip(incoming, elementIds(context, place.key, incoming)).flatMap(([item, id]) =>
    known.has(id) ? [] : [item],
  );
  return [...current, ...added];
};

const MERGERS: Readonly<Record<Shape, Merger>> = {
  map: mergeMap(undefined),
  ordered: mergeMap(true),
  loose: mergeMap(false),
  keyed: mergeArray(false),
  sequence: mergeArray(true),
  set: mergeSet,
  append: mergeAppend,
  text: mergeTextField,
  scalar: mergeWhole,
  opaque: mergeWhole,
};
