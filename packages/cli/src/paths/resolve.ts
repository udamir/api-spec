/**
 * Resolution of change paths (AD §6.3): a JSON Pointer from the root of a group's content whose array segments are
 * identity selectors. Resolution walks the value with its OpenAPI context, so it knows which arrays are keyed, and
 * never throws: a path that does not resolve is a typed failure.
 */
import { childContext, type Context } from '../oas/index.ts';
import {
  childPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  parsePointer,
  type Json,
  type JsonArray,
  type JsonObject,
} from '../util/index.ts';
import { addressingOf, matchesSelector, parseSelector, type Selector } from './selector.ts';

/**
 * Why a path does not resolve or an operation's precondition fails:
 * - `bad-path`: not a JSON Pointer, or an array segment that is not a selector;
 * - `missing`: the node (or one of its parents) does not exist;
 * - `exists`: `add` of a node that exists, `rename` onto an existing key;
 * - `enters-ref`: the path continues into the target of a `$ref` (RV-012);
 * - `positional`: a keyed array (parameters, servers, tags, scalar sets) addressed by position (RV-012);
 * - `ambiguous`: a selector matches several elements;
 * - `not-container`: a segment below a scalar;
 * - `selector-mismatch`: `add` at a selector whose value does not have that identity;
 * - `root`: the operation is not allowed on the root (`remove`, `rename` of `""`);
 * - `not-renamable`: `rename` of an array element.
 */
export type PathFailureReason =
  | 'bad-path'
  | 'missing'
  | 'exists'
  | 'enters-ref'
  | 'positional'
  | 'ambiguous'
  | 'not-container'
  | 'selector-mismatch'
  | 'root'
  | 'not-renamable';

export interface PathFailure {
  readonly ok: false;
  readonly reason: PathFailureReason;
  /** Concrete pointer of the deepest node that was reached */
  readonly at: string;
}

/** A node a path resolved to. */
export interface Located {
  readonly ok: true;
  /** Concrete JSON Pointer (array positions) */
  readonly pointer: string;
  /** Concrete segments: member names and array indices */
  readonly segments: readonly (string | number)[];
  readonly value: Json;
  readonly context: Context;
}

export type Resolution = Located | PathFailure;

interface Cursor {
  readonly pointer: string;
  readonly segments: readonly (string | number)[];
  readonly value: Json;
  readonly context: Context;
}

export function fail(reason: PathFailureReason, at: string): PathFailure {
  return { ok: false, reason, at };
}

/** Whether an object is a reference (`$ref` string), whose target lives in another node or file. */
export function isReference(value: Json): value is JsonObject {
  return isJsonObject(value) && isString(getProp(value, '$ref'));
}

function step(cursor: Cursor, segment: string | number, value: Json): Cursor {
  return {
    pointer: childPointer(cursor.pointer, segment),
    segments: [...cursor.segments, segment],
    value,
    context: childContext(cursor.context, segment, value),
  };
}

function memberStep(cursor: Cursor, object: JsonObject, segment: string): Cursor | PathFailure {
  const child = getProp(object, segment);
  if (child !== undefined) return step(cursor, segment, child);
  return fail(isReference(object) ? 'enters-ref' : 'missing', cursor.pointer);
}

/** The single element a selector names, with its index; a failure when it names none, several, or a refused position. */
export function selectElement(
  array: JsonArray,
  context: Context,
  selector: Selector,
): readonly [number, Json] | PathFailureReason {
  if (selector.kind === 'append') return 'missing';
  if (selector.kind === 'index') {
    if (addressingOf(context).kind !== 'index') return 'positional';
    const element = array[selector.index];
    return element === undefined ? 'missing' : [selector.index, element];
  }
  const [first, second] = [...array.entries()].filter(([, element]) => matchesSelector(selector, element));
  if (first === undefined) return 'missing';
  return second === undefined ? first : 'ambiguous';
}

function elementStep(cursor: Cursor, array: JsonArray, segment: string): Cursor | PathFailure {
  const selector = parseSelector(segment);
  if (selector === undefined) return fail('bad-path', cursor.pointer);
  const selected = selectElement(array, cursor.context, selector);
  if (typeof selected === 'string') return fail(selected, cursor.pointer);
  return step(cursor, selected[0], selected[1]);
}

function descend(cursor: Cursor, segment: string): Cursor | PathFailure {
  const { value } = cursor;
  if (isJsonArray(value)) return elementStep(cursor, value, segment);
  if (isJsonObject(value)) return memberStep(cursor, value, segment);
  return fail('not-container', cursor.pointer);
}

function walk(start: Cursor, segments: readonly string[]): Cursor | PathFailure {
  let cursor = start;
  for (const segment of segments) {
    const next = descend(cursor, segment);
    if ('ok' in next) return next;
    cursor = next;
  }
  return cursor;
}

/** The segments of a change path, or `undefined` when it is not a JSON Pointer. */
export function pathSegments(path: string): readonly string[] | undefined {
  return parsePointer(path);
}

export interface Walked {
  /** The parent cursor (the root for a one-segment path), or the failure reaching it */
  readonly parent: Located | PathFailure;
  /** The last raw segment, `undefined` for the root path */
  readonly last: string | undefined;
}

function located(cursor: Cursor): Located {
  return { ok: true, ...cursor };
}

/** Resolves every segment but the last: what `add` and `rename` need. */
export function resolveParent(root: Json, rootContext: Context, path: string): Walked {
  const segments = pathSegments(path);
  if (segments === undefined) return { parent: fail('bad-path', ''), last: undefined };
  const start: Cursor = { pointer: '', segments: [], value: root, context: rootContext };
  const last = segments.at(-1);
  const parent = walk(start, segments.slice(0, -1));
  return { parent: 'ok' in parent ? parent : located(parent), last };
}

/** Resolves a change path against a value whose root is in `rootContext`. */
export function resolvePath(root: Json, rootContext: Context, path: string): Resolution {
  const segments = pathSegments(path);
  if (segments === undefined) return fail('bad-path', '');
  const reached = walk({ pointer: '', segments: [], value: root, context: rootContext }, segments);
  return 'ok' in reached ? reached : located(reached);
}
