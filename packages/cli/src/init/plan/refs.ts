/**
 * Internal references of the working document: `#/components/<kind>/<name>` and other same-document pointers.
 */
import { refId } from '../../compare/index.ts';
import {
  canonicalJson,
  formatPointer,
  getAtPointer,
  getProp,
  isJsonObject,
  isString,
  objectFromEntries,
  parsePointer,
  type Json,
  type JsonObject,
} from '../../util/index.ts';

/** The segments of a pointer (none for a malformed one). */
export function segmentsOf(pointer: string): readonly string[] {
  return parsePointer(pointer) ?? [];
}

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
