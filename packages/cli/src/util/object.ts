import { isJsonArray, isJsonObject, type Json } from './guards.ts';

/**
 * Building objects with optional members under `exactOptionalPropertyTypes`: `{ ...optional('file', file) }` adds the
 * member only when the value is defined, so no `undefined` member is ever written and no branch is needed at the call.
 */
export function optional<K extends string, V>(key: K, value: V | undefined): { readonly [P in K]?: V } {
  const out: { [P in K]?: V } = {};
  if (value !== undefined) out[key] = value;
  return out;
}

/** The value of a map entry, or `fallback` when the key is absent. */
export function getOr<K, V>(map: ReadonlyMap<K, V>, key: K, fallback: V): V {
  const value = map.get(key);
  return value === undefined ? fallback : value;
}

/** Entries of a JSON container: indices of an array, members of an object, none for a scalar. */
export function containerEntries(value: Json): readonly (readonly [string | number, Json])[] {
  if (isJsonArray(value)) return value.map((item, index) => [index, item] as const);
  return isJsonObject(value) ? Object.entries(value) : [];
}

/** Pairs of the elements at the same index of two arrays, as long as the shorter one. */
export function zip<A, B>(a: readonly A[], b: readonly B[]): (readonly [A, B])[] {
  const right = b[Symbol.iterator]();
  return a.flatMap((item) => {
    const next = right.next();
    return next.done === true ? [] : [[item, next.value] as const];
  });
}

/** Appends a value to the list of a key, creating the list on first use (linear, unlike copying the list). */
export function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}
