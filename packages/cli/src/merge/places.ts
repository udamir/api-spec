/**
 * Where a node sits in a file and how it merges (AD §12.2 step 3): its identity path, its OpenAPI context and its
 * merge shape. Identity paths are JSON Pointers whose array segments are identities, never positions: parameters by
 * `(in, name)`, servers by URL, tags by name, migration groups by `file`, change items by `path`, composition members and the inventory by
 * `$ref`, set and sequence members by value, anything else by structural hash (AD §6.3 selector syntax, plus
 * `[#<hash>]`). The version key of a model file is the slot `{version}`, so content keeps its identity when the
 * version moves.
 */
import {
  ROOT_CONTEXTS,
  childContext,
  contextName,
  nodeKind,
  type Context,
  type NodeKind,
  type RootKind,
} from '../oas/index.ts';
import { formatSelector, selectorFor } from '../paths/index.ts';
import { parseVersion } from '../revision/index.ts';
import {
  canonicalJson,
  childPointer,
  formatPointer,
  getProp,
  unescapeSegment,
  isJsonArray,
  isJsonObject,
  isString,
  sha256,
  zip,
  type Json,
  type JsonArray,
  type JsonObject,
} from '../util/index.ts';

/** The identity segment of the version key of a model file. */
export const VERSION_SLOT = '{version}';

const MODEL_ROOTS: ReadonlySet<RootKind> = new Set(['schema-model', 'example-model']);
/** Files whose opaque objects still merge key by key (no OpenAPI structure to rely on). */
const LOOSE_ROOTS: ReadonlySet<RootKind> = new Set(['plain', 'manifest']);

export interface Place {
  readonly root: RootKind;
  /** Identity path */
  readonly path: string;
  readonly depth: number;
  /** Context of the parent node; `undefined` at the root */
  readonly parent: Context | undefined;
  /** Member name of the node, or for an array element the member name of its array */
  readonly key: string;
  readonly element: boolean;
}

/** How a node merges. */
export type Shape =
  | 'map'
  | 'ordered'
  | 'loose'
  | 'keyed'
  | 'sequence'
  | 'set'
  | 'append'
  | 'text'
  | 'scalar'
  | 'opaque';

const BY_KIND: Readonly<Record<NodeKind, Shape>> = {
  object: 'map',
  'named-map': 'map',
  'version-map': 'map',
  'ordered-map': 'ordered',
  'keyed-array': 'keyed',
  'protected-sequence': 'sequence',
  set: 'set',
  text: 'text',
  scalar: 'scalar',
  opaque: 'opaque',
};

export function isModelRoot(root: RootKind): boolean {
  return MODEL_ROOTS.has(root);
}

export function rootPlace(root: RootKind): Place {
  return { root, path: '', depth: 0, parent: undefined, key: '', element: false };
}

/** The identity segment of a member: the version key of a model file becomes `{version}`. */
export function memberSegment(place: Place, key: string): string {
  return place.depth === 0 && isModelRoot(place.root) && parseVersion(key) !== undefined ? VERSION_SLOT : key;
}

/** The context of the node at a place holding `value`. */
export function contextOf(place: Place, value: Json): Context {
  if (place.parent === undefined) return ROOT_CONTEXTS[place.root];
  if (place.element) return childContext(place.parent, 0, value);
  const key = place.depth === 1 && place.key === VERSION_SLOT && isModelRoot(place.root) ? 'v1.0' : place.key;
  return childContext(place.parent, key, value);
}

export function childPlace(place: Place, context: Context, segment: string): Place {
  return {
    root: place.root,
    path: childPointer(place.path, segment),
    depth: place.depth + 1,
    parent: context,
    key: segment,
    element: false,
  };
}

export function elementPlace(place: Place, context: Context, id: string): Place {
  return {
    root: place.root,
    path: childPointer(place.path, id),
    depth: place.depth + 1,
    parent: context,
    key: place.key,
    element: true,
  };
}

/** The merge shape of a value in a context. */
export function shapeOf(place: Place, context: Context, value: Json): Shape {
  const kind = nodeKind(context, value);
  if (kind === 'opaque' && isJsonObject(value) && LOOSE_ROOTS.has(place.root)) return 'loose';
  if (place.root === 'inventory' && place.depth === 1 && isJsonArray(value)) return 'append';
  return BY_KIND[kind];
}

/** A node's value on each side (an absent member: the node is absent on that side). */
export interface Triple {
  readonly base: Json | undefined;
  readonly current: Json | undefined;
  readonly incoming: Json | undefined;
}

export interface Typed {
  readonly shape: Shape;
  readonly context: Context;
}

/** The shape and context every present value shares, or `undefined` when they differ. */
export function commonShape(place: Place, triple: Triple): Typed | undefined {
  let found: Typed | undefined;
  for (const value of [triple.base, triple.current, triple.incoming]) {
    if (value === undefined) continue;
    const context = contextOf(place, value);
    const typed = { shape: shapeOf(place, context, value), context };
    if (found === undefined) found = typed;
    else if (found.shape !== typed.shape || contextName(found.context) !== contextName(typed.context)) return undefined;
  }
  return found;
}

const NO_MEMBERS: JsonObject = {};
const NO_ITEMS: JsonArray = [];

/** The members of an object value (none for anything else). */
export function membersOf(value: Json | undefined): JsonObject {
  return isJsonObject(value) ? value : NO_MEMBERS;
}

/** The elements of an array value (none for anything else). */
export function itemsOf(value: Json | undefined): JsonArray {
  return isJsonArray(value) ? value : NO_ITEMS;
}

/** A string value (empty for anything else). */
export function textOf(value: Json | undefined): string {
  return isString(value) ? value : '';
}

const HASH_LENGTH = 12;

/** Structural-hash identity of an element. */
export function hashId(item: Json): string {
  return `[#${sha256(canonicalJson(item)).slice(0, HASH_LENGTH)}]`;
}

function fieldId(item: Json, member: string): string {
  const value = isJsonObject(item) ? getProp(item, member) : undefined;
  return isString(value) ? formatSelector({ kind: 'fields', fields: [[member, value]] }) : hashId(item);
}

/**
 * Natural keys of list elements: migration groups by `file`, change items by `path` (so a value edit is an edit of the
 * item and a removal against an edit is MG-002, never a second item on the same path), composition members by `$ref`.
 */
const MEMBER_IDENTITY: Readonly<Record<string, string>> = {
  ChangeGroup: 'file',
  ChangeItem: 'path',
  Schema: '$ref',
  Reference: '$ref',
};

function listId(context: Context, of: Context, item: Json, index: number): string {
  if (of.kind !== 'object') return hashId(item);
  const member = MEMBER_IDENTITY[of.type];
  if (member !== undefined) return fieldId(item, member);
  const selector = selectorFor(context, item, index);
  return selector === undefined || selector.kind === 'index' ? hashId(item) : formatSelector(selector);
}

function baseId(context: Context, key: string, item: Json, index: number): string {
  if (context.kind === 'set' || context.kind === 'sequence') {
    const selector = selectorFor(context, item, index);
    return selector === undefined ? hashId(item) : formatSelector(selector);
  }
  if (context.kind === 'list' && key !== 'prefixItems') return listId(context, context.of, item, index);
  return String(index);
}

/** Unique identities of the elements of an array (`#2`, `#3` for repeats). */
export function elementIds(context: Context, key: string, items: JsonArray): string[] {
  const seen = new Map<string, number>();
  return items.map((item, index) => {
    const id = baseId(context, key, item, index);
    const count = (seen.get(id) ?? 0) + 1;
    seen.set(id, count);
    return count === 1 ? id : `${id}#${count}`;
  });
}

/** One node met by `walkValue`. */
export interface Visit {
  readonly place: Place;
  readonly context: Context;
  readonly value: Json;
}

/** Every node of a value with its place, pre-order; members and elements in their order. */
export function* walkValue(value: Json, root: RootKind): Generator<Visit> {
  const stack: Visit[] = [{ place: rootPlace(root), context: ROOT_CONTEXTS[root], value }];
  for (let visit = stack.pop(); visit !== undefined; visit = stack.pop()) {
    yield visit;
    stack.push(...childVisits(visit).toReversed());
  }
}

/** The raw segments of an identity path. */
export function pathSegments(path: string): string[] {
  return path === '' ? [] : path.slice(1).split('/').map(unescapeSegment);
}

/** The node at an identity path of a value, or `undefined`. */
export function nodeAt(value: Json | undefined, root: RootKind, path: string): Json | undefined {
  if (value === undefined) return undefined;
  let visit: Visit | undefined = { place: rootPlace(root), context: ROOT_CONTEXTS[root], value };
  for (const segment of pathSegments(path)) {
    const target = childPointer(visit.place.path, segment);
    visit = childVisits(visit).find((child) => child.place.path === target);
    if (visit === undefined) return undefined;
  }
  return visit.value;
}

/** Every proper ancestor path of an identity path, from the root down. */
export function ancestorPaths(path: string): string[] {
  const segments = pathSegments(path);
  return segments.map((_segment, index) => formatPointer(segments.slice(0, index)));
}

/** The data path segments of a node's children (member keys, element indexes), in `childVisits`' order. */
export function childKeys(value: Json): readonly (string | number)[] {
  if (isJsonArray(value)) return value.map((_item, index) => index);
  return isJsonObject(value) ? Object.keys(value) : [];
}

/** The children of a node with their places. */
export function childVisits(visit: Visit): Visit[] {
  const { place, context, value } = visit;
  if (isJsonArray(value)) {
    return zip(value, elementIds(context, place.key, value)).map(([item, id]) => {
      const child = elementPlace(place, context, id);
      return { place: child, context: contextOf(child, item), value: item };
    });
  }
  if (!isJsonObject(value)) return [];
  return Object.entries(value).map(([key, item]) => {
    const child = childPlace(place, context, memberSegment(place, key));
    return { place: child, context: contextOf(child, item), value: item };
  });
}
