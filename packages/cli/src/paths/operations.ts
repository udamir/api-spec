/**
 * The four change operations of AD §6.2 on JSON values, with their implicit preconditions (AD §6.2: `add` needs the
 * parent and no node, `remove` and `update` need the node, `rename` needs the source and no target). Values are never
 * mutated: every operation returns a new root that shares the untouched subtrees. A failed precondition is a typed
 * result, never an exception.
 */
import type { Context } from '../oas/index.ts';
import {
  childPointer,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  type Json,
  type JsonArray,
  type JsonObject,
} from '../util/index.ts';
import {
  fail,
  resolveParent,
  resolvePath,
  selectElement,
  type Located,
  type PathFailure,
  type Resolution,
} from './resolve.ts';
import { addressingOf, matchesSelector, parseSelector, selectorFor, type Selector } from './selector.ts';

/** The result of an operation: the new root and the concrete pointer of the node it wrote. */
export type Applied = { readonly ok: true; readonly value: Json; readonly pointer: string } | PathFailure;

export interface PathTarget {
  /** The root value (a group's content: model content, an Operation Object, a plain document) */
  readonly root: Json;
  /** The context of the root (`ROOT_CONTEXTS[kind]`, or the model content context) */
  readonly context: Context;
  /** The change path */
  readonly path: string;
}

type Segment = string | number;

/** The children of a container with the child at `segment` replaced by `replace(child)` (`undefined` drops it). */
function rewriteArray(array: JsonArray, index: Segment, inner: (node: Json) => Json | undefined): Json {
  return array.flatMap((element, at) => {
    if (at !== index) return [element];
    const next = inner(element);
    return next === undefined ? [] : [next];
  });
}

function rewriteObject(object: JsonObject, key: Segment, inner: (node: Json) => Json | undefined): Json {
  return objectFromEntries(
    Object.entries(object).flatMap(([name, member]): (readonly [string, Json])[] => {
      if (name !== key) return [[name, member]];
      const next = inner(member);
      return next === undefined ? [] : [[name, next]];
    }),
  );
}

/** Replaces the node at `segments` with `replace(node)`; `undefined` removes it. Copies only along the path. */
function rewrite(
  node: Json,
  segments: readonly Segment[],
  replace: (node: Json) => Json | undefined,
): Json | undefined {
  const [head, ...rest] = segments;
  if (head === undefined) return replace(node);
  const inner = (child: Json): Json | undefined => rewrite(child, rest, replace);
  if (isJsonArray(node)) return rewriteArray(node, head, inner);
  /* v8 ignore next -- segments come from resolving this value, so a member segment always meets an object */
  return isJsonObject(node) ? rewriteObject(node, head, inner) : node;
}

function applied(root: Json, at: Located, replace: (node: Json) => Json | undefined, pointer: string): Applied {
  /* v8 ignore next -- only the root can be dropped, and removeNode refuses the root */
  return { ok: true, value: rewrite(root, at.segments, replace) ?? null, pointer };
}

/** The node at a path. */
export function getNode(target: PathTarget): Resolution {
  return resolvePath(target.root, target.context, target.path);
}

/** Whether a path resolves to a node. */
export function hasNode(target: PathTarget): boolean {
  return getNode(target).ok;
}

function addToObject(target: PathTarget, parent: Located, key: string, value: Json): Applied {
  const object = parent.value;
  if (!isJsonObject(object)) return fail('not-container', parent.pointer);
  const pointer = childPointer(parent.pointer, key);
  if (Object.hasOwn(object, key)) return fail('exists', pointer);
  return applied(target.root, parent, () => objectFromEntries([...Object.entries(object), [key, value]]), pointer);
}

function hasIdentityTwin(array: JsonArray, context: Context, value: Json): boolean {
  const identity = selectorFor(context, value, array.length);
  return (
    identity !== undefined && identity.kind !== 'index' && array.some((element) => matchesSelector(identity, element))
  );
}

function insertionPosition(array: JsonArray, context: Context, index: number): number | PathFailure['reason'] {
  if (addressingOf(context).kind !== 'index') return 'positional';
  return index <= array.length ? index : 'missing';
}

/** Where `add` puts an element: an index, or a failure reason. */
function insertionIndex(
  array: JsonArray,
  context: Context,
  selector: Selector,
  value: Json,
): number | PathFailure['reason'] {
  if (selector.kind === 'index') return insertionPosition(array, context, selector.index);
  if (hasIdentityTwin(array, context, value)) return 'exists';
  if (selector.kind === 'append') return array.length;
  const present = selectElement(array, context, selector);
  if (present !== 'missing') return typeof present === 'string' ? present : 'exists';
  return matchesSelector(selector, value) ? array.length : 'selector-mismatch';
}

function addToArray(
  target: PathTarget,
  at: { parent: Located; array: JsonArray },
  segment: string,
  value: Json,
): Applied {
  const { parent, array } = at;
  const selector = parseSelector(segment);
  if (selector === undefined) return fail('bad-path', parent.pointer);
  const index = insertionIndex(array, parent.context, selector, value);
  if (typeof index !== 'number') return fail(index, parent.pointer);
  return applied(target.root, parent, () => array.toSpliced(index, 0, value), childPointer(parent.pointer, index));
}

/** `add`: creates the node; the parent must exist and the node must not (in an array: no element with its identity). */
export function addNode(target: PathTarget, value: Json): Applied {
  const { parent, last } = resolveParent(target.root, target.context, target.path);
  if (!parent.ok) return parent;
  if (last === undefined) return fail('exists', '');
  const container = parent.value;
  return isJsonArray(container)
    ? addToArray(target, { parent, array: container }, last, value)
    : addToObject(target, parent, last, value);
}

/** `remove`: deletes the node, which must exist; the root cannot be removed. */
export function removeNode(target: PathTarget): Applied {
  if (target.path === '') return fail('root', '');
  const at = getNode(target);
  if (!at.ok) return at;
  return applied(target.root, at, () => undefined, at.pointer);
}

/**
 * Whether the element an update replaces would get the identity of another element of its set or keyed array (an
 * element of an index-addressed array has none): a selector must name exactly one element (AD §6.3), as for `add`.
 */
function siblingTwin(target: PathTarget, at: Located, value: Json): boolean {
  if (target.path === '') return false;
  const { parent } = resolveParent(target.root, target.context, target.path);
  if (!parent.ok || !isJsonArray(parent.value)) return false;
  const index = at.segments.at(-1);
  const siblings = parent.value.filter((_, position) => position !== index);
  return hasIdentityTwin(siblings, parent.context, value);
}

/** `update`: replaces the value of the node, which must exist (the root included). */
export function updateNode(target: PathTarget, value: Json): Applied {
  const at = getNode(target);
  if (!at.ok) return at;
  if (siblingTwin(target, at, value)) return fail('exists', at.pointer);
  return applied(target.root, at, () => value, at.pointer);
}

/**
 * `rename`: changes the last segment of the path to `to` under the same parent, keeping the member's position. The
 * source must exist and `to` must not; the root (a file rename) is handled by the apply engine, not here.
 */
export function renameNode(target: PathTarget, to: string): Applied {
  if (target.path === '') return fail('root', '');
  const { parent } = resolveParent(target.root, target.context, target.path);
  if (!parent.ok) return parent;
  const at = getNode(target);
  if (!at.ok) return at;
  const object = parent.value;
  if (!isJsonObject(object)) return fail('not-renamable', at.pointer);
  if (Object.hasOwn(object, to)) return fail('exists', parent.pointer);
  const from = String(at.segments.at(-1));
  const entries = Object.entries(object).map(([key, member]): readonly [string, Json] => [
    key === from ? to : key,
    member,
  ]);
  return applied(target.root, parent, () => objectFromEntries(entries), childPointer(parent.pointer, to));
}
