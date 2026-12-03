/**
 * Structural pairing of the members of two reference cycles for the classifier (cycles-02, cycles-03): the entered
 * members pair first; then both sides are walked in parallel along the keys they share, and two `$cycle` leaves at the
 * same place pair the members they reference. A member is named by the path it was first reached on (the side's own
 * occurrence in the resolved schema, never another copy's component name). Discriminator mappings are not followed: a
 * mapping value names a schema by a wire value, so a value retargeted would pair two different schemas. Members left
 * over (reached only through a mapping) pair by their definition pointer and are named `/$cycle/<model name>`.
 * Members reached on one side only (a member added to or removed from the cycle) are not paired: the change that
 * reaches them (a property added or removed, a reference retargeted) is classified where it is.
 */
import { childPointer } from '../util/index.ts';
import type { ModelNode, SccTable } from './node.ts';

/** Two paired members and the path the before member was first reached on, relative to the entered member. */
export interface Edge {
  readonly before: number;
  readonly after: number;
  readonly path: string;
}

export interface CyclePairing {
  /** before member index → after member index */
  readonly map: ReadonlyMap<number, number>;
  /** The pairs in the order they were reached, the entered members first (path `''`) */
  readonly pairs: readonly Edge[];
}

function entriesOf(node: ModelNode): readonly (readonly [string, ModelNode])[] {
  return node.t === 'map' || node.t === 'omap' ? node.entries : [];
}

function itemsOf(node: ModelNode): readonly ModelNode[] {
  return node.t === 'seq' || node.t === 'set' ? node.items : [];
}

/** The `$cycle` leaves at the same places of two member contents; nested cycle tables and mappings are not entered. */
function edges(pair: { readonly before: ModelNode; readonly after: ModelNode }, path: string, out: Edge[]): void {
  const { before, after } = pair;
  if (before.t === 'cycle' && after.t === 'cycle') {
    out.push({ before: before.n, after: after.n, path });
    return;
  }
  if (before.scc !== undefined || after.scc !== undefined) return;
  const right = new Map(entriesOf(after));
  for (const [key, node] of entriesOf(before)) {
    const other = right.get(key);
    if (other !== undefined && key !== 'discriminator')
      edges({ before: node, after: other }, childPointer(path, key), out);
  }
  const items = itemsOf(after);
  itemsOf(before).forEach((node, index) => {
    const other = items[index];
    if (other !== undefined) edges({ before: node, after: other }, childPointer(path, index), out);
  });
}

/** `/$cycle/<model name>`: the last segment of the definition the member was built from (its component name). */
function memberPath(member: ModelNode): string {
  return `/$cycle/${member.src.slice(member.src.lastIndexOf('/') + 1)}`;
}

class Pairing {
  readonly map = new Map<number, number>();
  readonly used = new Set<number>();
  readonly pairs: Edge[] = [];
  readonly #before: SccTable;
  readonly #after: SccTable;

  constructor(before: SccTable, after: SccTable) {
    this.#before = before;
    this.#after = after;
  }

  /** Pairs `edge` unless one of its members is paired already; returns whether it did. */
  add(edge: Edge): boolean {
    if (this.map.has(edge.before) || this.used.has(edge.after)) return false;
    this.map.set(edge.before, edge.after);
    this.used.add(edge.after);
    this.pairs.push(edge);
    return true;
  }

  /** Pairs the members reached from `start`, breadth first. */
  spread(start: readonly Edge[]): void {
    const queue = [...start];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const left = this.#before.members[next.before];
      const right = this.#after.members[next.after];
      /* v8 ignore next -- paired indexes come from the tables' own `$cycle` leaves */
      if (left === undefined || right === undefined) continue;
      const found: Edge[] = [];
      edges({ before: left, after: right }, next.path, found);
      for (const edge of found) if (this.add(edge)) queue.push(edge);
    }
  }

  /** The members not reached structurally, paired by definition pointer. */
  leftovers(): Edge[] {
    const afterBySrc = new Map(this.#after.members.map((member, index) => [member.src, index] as const));
    return this.#before.members.flatMap((member, index) => {
      const other = afterBySrc.get(member.src);
      if (other === undefined) return [];
      const edge = { before: index, after: other, path: memberPath(member) };
      return this.add(edge) ? [edge] : [];
    });
  }
}

/** Pairs the members of two cycle tables from the entered members outwards. */
export function pairStructurally(before: SccTable, after: SccTable): CyclePairing {
  const pairing = new Pairing(before, after);
  const entry = { before: before.index, after: after.index, path: '' };
  pairing.add(entry);
  pairing.spread([entry]);
  pairing.spread(pairing.leftovers());
  return { map: pairing.map, pairs: pairing.pairs };
}
