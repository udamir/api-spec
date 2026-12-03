/**
 * Linked pairs (AD §12.2 step 4, MG-013): nodes that only make sense together. When each side changed a different
 * node of one pair, taking both changes could produce a contract neither side wrote (a required property that no
 * longer exists, a default outside the enum), so the pair is one conflict on its container:
 * - `required` ↔ `properties` of one schema, for the same property name;
 * - `default`/`const`/`examples` ↔ `type`/`enum`/bounds of one schema;
 * - discriminator `mapping` ↔ `oneOf`/`anyOf` members of one schema;
 * - the route template (`x-aspec-endpoint`) ↔ the path parameters of an endpoint.
 */
import type { RootKind } from '../oas/index.ts';
import { formatSelector } from '../paths/index.ts';
import {
  canonicalJson,
  childPointer,
  formatPointer,
  isJsonArray,
  isJsonObject,
  isString,
  type Json,
} from '../util/index.ts';
import { diffValues, type Change } from './diff.ts';
import { ancestorPaths } from './places.ts';
import type { Equality } from './similar.ts';

export type LinkKind = 'required-properties' | 'default-constraints' | 'mapping-members' | 'route-parameters';

/** One linked pair both sides touched: its container and the nodes the conflict decides together. */
export interface LinkedPair {
  readonly kind: LinkKind;
  readonly container: string;
  readonly nodes: readonly string[];
}

export interface LinkedIndex {
  /** Pair of each decided node */
  readonly forced: ReadonlyMap<string, LinkedPair>;
  /** Ancestors of decided nodes (the merge must descend into them) */
  readonly ancestors: ReadonlySet<string>;
}

export const NO_LINKS: LinkedIndex = { forced: new Map(), ancestors: new Set() };

interface Touch {
  readonly kind: LinkKind;
  /** Which node of the pair the change touched */
  readonly role: 'a' | 'b';
  readonly container: string;
  /** The node the conflict decides */
  readonly node: string;
  /** Property name (`required` ↔ `properties`) */
  readonly name?: string;
}

const VALUE_KEYWORDS: ReadonlySet<string> = new Set(['default', 'const', 'examples']);
const CONSTRAINT_KEYWORDS: ReadonlySet<string> = new Set([
  'type',
  'enum',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'multipleOf',
  'pattern',
  'format',
]);
const MEMBER_KEYWORDS: ReadonlySet<string> = new Set(['oneOf', 'anyOf']);

/** A change seen from the nearest schema above it: the keyword below the schema and how deep the change is. */
interface SchemaView {
  readonly change: Change;
  readonly container: string;
  readonly keyword: string;
  /** Segments below the keyword */
  readonly depth: number;
  readonly prefix: readonly string[];
}

/** The segment at an index, `''` past the end. */
function segmentAt(segments: readonly string[], index: number): string {
  return index < 0 ? '' : (segments[index] ?? '');
}

function schemaView(change: Change): SchemaView | undefined {
  const at = change.schemas.findLast((depth) => depth < change.segments.length);
  if (at === undefined) return undefined;
  return {
    change,
    container: formatPointer(change.segments.slice(0, at)),
    keyword: segmentAt(change.segments, at),
    depth: change.segments.length - at - 1,
    prefix: change.segments.slice(0, at + 1),
  };
}

function names(value: Json | undefined): string[] {
  if (isJsonArray(value)) return value.filter(isString);
  return isJsonObject(value) ? Object.keys(value) : [];
}

function requiredTouches(view: SchemaView): Touch[] {
  const { change, container } = view;
  const node = formatPointer(view.prefix);
  if (view.depth === 0) {
    return names(change.after ?? change.before).map((name) => ({
      kind: 'required-properties',
      role: 'a',
      container,
      node: childPointer(node, formatSelector({ kind: 'value', text: name })),
      name,
    }));
  }
  const name = change.after ?? change.before;
  if (!isString(name)) return [];
  return [{ kind: 'required-properties', role: 'a', container, node: formatPointer(change.segments), name }];
}

function propertyTouches(view: SchemaView): Touch[] {
  const { change, container } = view;
  if (change.action !== 'add' && change.action !== 'remove') return [];
  if (view.depth > 0) {
    const name = segmentAt(change.segments, view.prefix.length);
    return [{ kind: 'required-properties', role: 'b', container, node: formatPointer([...view.prefix, name]), name }];
  }
  return names(change.after ?? change.before).map((name) => ({
    kind: 'required-properties',
    role: 'b',
    container,
    node: formatPointer([...view.prefix, name]),
    name,
  }));
}

function keywordTouch(view: SchemaView, kind: LinkKind, role: 'a' | 'b'): Touch[] {
  return [{ kind, role, container: view.container, node: formatPointer(view.prefix) }];
}

/** A member whose `$ref` changed in place (a paired edit): the members changed as much as an added one. */
function memberRefTouches(change: Change): Touch[] {
  const { segments } = change;
  const at = segments.length - 3;
  const isMemberRef =
    segmentAt(segments, segments.length - 1) === '$ref' && MEMBER_KEYWORDS.has(segmentAt(segments, at));
  if (!isMemberRef || !change.schemas.includes(at)) return [];
  const node = formatPointer(segments.slice(0, at + 1));
  return [{ kind: 'mapping-members', role: 'b', container: formatPointer(segments.slice(0, at)), node }];
}

function schemaTouches(change: Change): Touch[] {
  const view = schemaView(change);
  if (view === undefined) return [];
  if (view.keyword === 'required') return requiredTouches(view);
  if (view.keyword === 'properties') return propertyTouches(view);
  if (VALUE_KEYWORDS.has(view.keyword)) return keywordTouch(view, 'default-constraints', 'a');
  if (CONSTRAINT_KEYWORDS.has(view.keyword)) return keywordTouch(view, 'default-constraints', 'b');
  if (view.keyword === 'discriminator') return keywordTouch(view, 'mapping-members', 'a');
  return MEMBER_KEYWORDS.has(view.keyword) ? keywordTouch(view, 'mapping-members', 'b') : [];
}

function routeTouches(change: Change): Touch[] {
  const first = segmentAt(change.segments, 0);
  const second = segmentAt(change.segments, 1);
  if (first === 'x-aspec-endpoint')
    return [{ kind: 'route-parameters', role: 'a', container: '', node: '/x-aspec-endpoint' }];
  if (first !== 'parameters' || !second.startsWith('[in=path,')) return [];
  return [{ kind: 'route-parameters', role: 'b', container: '', node: formatPointer([first, second]) }];
}

function touchesOf(changes: readonly Change[], root: RootKind): Touch[] {
  return changes.flatMap((change) => [
    ...schemaTouches(change),
    ...memberRefTouches(change),
    ...(root === 'endpoint' ? routeTouches(change) : []),
  ]);
}

function signature(change: Change): string {
  return `${formatPointer(change.segments)}\u0000${change.action}\u0000${canonicalJson(change.after ?? null)}`;
}

function onlyOn(changes: readonly Change[], other: readonly Change[]): Change[] {
  const shared = new Set(other.map(signature));
  return changes.filter((change) => !shared.has(signature(change)));
}

function matches(a: Touch, b: Touch): boolean {
  return a.kind === b.kind && a.container === b.container && a.role !== b.role && a.name === b.name;
}

function indexOf(pairs: ReadonlyMap<string, { kind: LinkKind; container: string; nodes: Set<string> }>): LinkedIndex {
  const forced = new Map<string, LinkedPair>();
  const ancestors = new Set<string>();
  for (const { kind, container, nodes } of pairs.values()) {
    const pair = { kind, container, nodes: [...nodes].sort() };
    for (const node of pair.nodes) {
      forced.set(node, pair);
      for (const path of ancestorPaths(node)) ancestors.add(path);
    }
  }
  return { forced, ancestors };
}

export interface LinkInput {
  readonly base: Json | undefined;
  readonly current: Json | undefined;
  readonly incoming: Json | undefined;
  readonly root: RootKind;
  readonly eq: Equality['eq'];
}

/** The linked pairs each side touched on a different node. */
export function findLinkedPairs(input: LinkInput): LinkedIndex {
  const { base, root, eq } = input;
  const current = diffValues({ before: base, after: input.current, root, eq });
  const incoming = diffValues({ before: base, after: input.incoming, root, eq });
  const fromCurrent = touchesOf(onlyOn(current, incoming), root);
  const fromIncoming = touchesOf(onlyOn(incoming, current), root);
  const pairs = new Map<string, { kind: LinkKind; container: string; nodes: Set<string> }>();
  for (const a of fromCurrent) {
    for (const b of fromIncoming.filter((touch) => matches(a, touch))) {
      const key = `${a.kind}\u0000${a.container}`;
      const pair = pairs.get(key) ?? { kind: a.kind, container: a.container, nodes: new Set<string>() };
      pair.nodes.add(a.node).add(b.node);
      pairs.set(key, pair);
    }
  }
  return indexOf(pairs);
}
