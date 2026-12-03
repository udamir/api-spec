/**
 * Internal references of the working document: `#/components/<kind>/<name>` and other same-document pointers, and
 * immutable edits at JSON Pointers.
 */
import { refId } from '../../compare/index.ts';
import {
  canonicalJson,
  formatPointer,
  getAtPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  parsePointer,
  type Json,
  type JsonObject,
} from '../../util/index.ts';

/** A value as text for names and keys: a string as it is, anything else as canonical JSON. */
export function textOf(value: Json | undefined): string {
  return isString(value) ? value : canonicalJson(value ?? null);
}

/** The pointer an internal reference names (`#/components/schemas/A` → `/components/schemas/A`), or `undefined`. */
export function internalPointer(ref: string): string | undefined {
  return ref.startsWith('#') ? refId(ref) : undefined;
}

/** The component name of a reference to `#/components/<kind>/<name>`, or `undefined`. */
export function componentName(ref: string, kind = 'schemas'): string | undefined {
  const pointer = internalPointer(ref);
  const segments = pointer === undefined ? undefined : parsePointer(pointer);
  if (segments?.length !== 3 || segments[0] !== 'components' || segments[1] !== kind) return undefined;
  return segments[2];
}

/** A reference to a component schema. */
export function schemaRef(name: string): string {
  return `#${formatPointer(['components', 'schemas', name])}`;
}

/** The `$ref` string of a Reference Object, or `undefined`. */
export function refOf(value: Json): string | undefined {
  if (!isJsonObject(value)) return undefined;
  const ref = getProp(value, '$ref');
  return isString(ref) ? ref : undefined;
}

/** The members of a reference object other than `$ref`. */
export function siblingsOf(value: JsonObject): JsonObject {
  return objectFromEntries(Object.entries(value).filter(([key]) => key !== '$ref'));
}

/** The node at a pointer (`undefined` when absent). */
export function nodeAt(root: Json, pointer: string): Json | undefined {
  return getAtPointer(root, pointer);
}

function replaceMember(container: JsonObject, segment: string, value: Json | undefined): JsonObject {
  const entries = Object.entries(container).filter(([key]) => key !== segment || value !== undefined);
  if (value === undefined) return objectFromEntries(entries);
  const present = entries.some(([key]) => key === segment);
  if (!present) return objectFromEntries([...entries, [segment, value]]);
  return objectFromEntries(entries.map(([key, item]): [string, Json] => [key, key === segment ? value : item]));
}

function replaceChild(container: Json, segment: string, value: Json | undefined): Json {
  if (isJsonArray(container)) {
    const index = Number(segment);
    return value === undefined ? container.toSpliced(index, 1) : container.with(index, value);
  }
  return isJsonObject(container) ? replaceMember(container, segment, value) : container;
}

function setSegments(root: Json, segments: readonly string[], value: Json | undefined): Json {
  const [head, ...rest] = segments;
  if (head === undefined) return value ?? root;
  const child = getAtPointer(root, formatPointer([head]));
  const next = rest.length === 0 ? value : setSegments(child ?? {}, rest, value);
  return replaceChild(root, head, next);
}

/** A new root with the node at `pointer` set (`undefined`: removed); missing objects on the way are created. */
export function setAt(root: JsonObject, pointer: string, value: Json | undefined): JsonObject {
  const segments = parsePointer(pointer) ?? [];
  const result = setSegments(root, segments, value);
  return isJsonObject(result) ? result : root;
}
