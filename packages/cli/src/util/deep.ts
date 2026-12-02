/** Structural operations on JSON values: copy, equality, freezing. */
import { isJsonArray, isJsonObject, setOwn, type Json, type MutableJsonObject } from './guards.ts';

/** A deep copy that shares nothing with the input (own enumerable members only, insertion order kept). */
export function clone<T extends Json>(value: T): T;
export function clone(value: Json): Json {
  return cloneAny(value);
}

function cloneAny(value: Json): Json {
  if (isJsonArray(value)) return value.map(cloneAny);
  if (isJsonObject(value)) {
    const out: MutableJsonObject = {};
    for (const [key, item] of Object.entries(value)) setOwn(out, key, cloneAny(item));
    return out;
  }
  return value;
}

/** Equality of JSON values; object member order is ignored, array order is not. */
export function deepEqual(a: Json, b: Json): boolean {
  return equalWith(a, b, false);
}

/** Like `deepEqual`, but object members must also be in the same order (protected ordered maps). */
export function deepEqualOrdered(a: Json, b: Json): boolean {
  return equalWith(a, b, true);
}

function equalWith(a: Json, b: Json, ordered: boolean): boolean {
  if (a === b) return true;
  if (isJsonArray(a)) return isJsonArray(b) && arraysEqual(a, b, ordered);
  if (isJsonObject(a)) return isJsonObject(b) && objectsEqual(a, b, ordered);
  return false;
}

function arraysEqual(a: readonly Json[], b: readonly Json[], ordered: boolean): boolean {
  return a.length === b.length && a.every((item, i) => equalWith(item, b[i] ?? null, ordered));
}

function objectsEqual(a: Readonly<Record<string, Json>>, b: Readonly<Record<string, Json>>, ordered: boolean): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(
    (key, i) =>
      (!ordered || keysB[i] === key) && Object.hasOwn(b, key) && equalWith(a[key] ?? null, b[key] ?? null, ordered),
  );
}

/** Freezes a value and everything inside it; returns the same value. */
export function deepFreeze<T extends Json>(value: T): T {
  if (isJsonArray(value) || isJsonObject(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}
