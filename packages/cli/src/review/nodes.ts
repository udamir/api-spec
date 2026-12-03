/**
 * Node-level differences of two JSON values: the smallest changed nodes as edits at JSON Pointers. Objects are compared
 * member by member, arrays of scalars as sets (`/required/[=name]`, AD §6.3 value selectors), other arrays of one length
 * element by element; anything else is replaced whole. Member order is not a change (formatting).
 */
import {
  canonicalJson,
  childPointer,
  deepEqual,
  getProp,
  isJsonArray,
  isJsonObject,
  isJsonPrimitive,
  isString,
  sortCodePoint,
  type Json,
  type JsonArray,
  type JsonObject,
  unescapeSegment,
  zip,
} from '../util/index.ts';
import type { NodeEdit } from './types.ts';

export interface DiffOptions {
  /** Pairs of nodes treated as equal (not entered): the nested marked schemas of a copy group member */
  readonly skip?: (pointer: string, before: Json, after: Json) => boolean;
}

interface Walk {
  readonly options: DiffOptions;
  readonly out: NodeEdit[];
}

/** The edits that turn `before` into `after`, in pointer order of the walk. */
export function diffValues(before: Json, after: Json, options: DiffOptions = {}): NodeEdit[] {
  const walk: Walk = { options, out: [] };
  diffNode(walk, '', before, after);
  return walk.out;
}

function diffNode(walk: Walk, pointer: string, before: Json, after: Json): void {
  if (deepEqual(before, after) || walk.options.skip?.(pointer, before, after) === true) return;
  if (isJsonObject(before) && isJsonObject(after)) diffObjects(walk, pointer, before, after);
  else if (isJsonArray(before) && isJsonArray(after)) diffArrays(walk, pointer, before, after);
  else walk.out.push({ pointer, action: 'replace', before, after });
}

function diffObjects(walk: Walk, pointer: string, before: JsonObject, after: JsonObject): void {
  for (const key of sortCodePoint([...new Set([...Object.keys(before), ...Object.keys(after)])])) {
    const left = getProp(before, key);
    const right = getProp(after, key);
    const at = childPointer(pointer, key);
    if (left === undefined) walk.out.push({ pointer: at, action: 'add', after: right ?? null });
    else if (right === undefined) walk.out.push({ pointer: at, action: 'remove', before: left });
    else diffNode(walk, at, left, right);
  }
}

function isScalarList(value: JsonArray): boolean {
  return value.every(isJsonPrimitive);
}

/** The value selector text of a set element: a string as it is, anything else as canonical JSON. */
export function elementText(value: Json): string {
  return isString(value) ? value : canonicalJson(value);
}

function diffArrays(walk: Walk, pointer: string, before: JsonArray, after: JsonArray): void {
  if (isScalarList(before) && isScalarList(after)) return diffSets(walk, pointer, before, after);
  if (before.length !== after.length) {
    walk.out.push({ pointer, action: 'replace', before, after });
    return;
  }
  zip(before, after).forEach(([left, right], index) => diffNode(walk, childPointer(pointer, index), left, right));
}

function texts(list: JsonArray): Set<string> {
  return new Set(list.map(elementText));
}

function diffSets(walk: Walk, pointer: string, before: JsonArray, after: JsonArray): void {
  const left = texts(before);
  const right = texts(after);
  const removed = before.filter((value) => !right.has(elementText(value)));
  const added = after.filter((value) => !left.has(elementText(value)));
  if (removed.length === 0 && added.length === 0) {
    walk.out.push({ pointer, action: 'replace', before, after });
    return;
  }
  const at = (value: Json): string => childPointer(pointer, `[=${elementText(value)}]`);
  for (const value of removed) walk.out.push({ pointer: at(value), action: 'remove', before: value });
  for (const value of added) walk.out.push({ pointer: at(value), action: 'add', after: value });
}

/** The last segment of a pointer, unescaped (`''` for the root). */
export function lastSegment(pointer: string): string {
  return unescapeSegment(pointer.slice(pointer.lastIndexOf('/') + 1));
}

/** Whether `pointer` is `ancestor` or below it. */
export function isUnder(pointer: string, ancestor: string): boolean {
  return pointer === ancestor || pointer.startsWith(`${ancestor}/`);
}
