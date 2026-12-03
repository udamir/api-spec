/**
 * JSON value types and the type guards that turn `unknown` (parsed YAML, JSON, process output) into typed data.
 * JSON values are read-only by type: code that builds a value uses `MutableJsonObject` / `Json[]` and hands out `Json`.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonArray = readonly Json[];
export interface JsonObject {
  readonly [key: string]: Json;
}
export type Json = JsonPrimitive | JsonArray | JsonObject;
export interface MutableJsonObject {
  [key: string]: Json;
}

/** Deepest nesting `isJson` accepts; deeper values are rejected instead of overflowing the stack. */
export const MAX_JSON_DEPTH = 512;

export function isString(value: unknown): value is string {
  return typeof value === 'string';
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

export function isJsonPrimitive(value: unknown): value is JsonPrimitive {
  return value === null || isString(value) || isFiniteNumber(value) || isBoolean(value);
}

/** A plain object (prototype `Object.prototype` or `null`); arrays, class instances and `null` are not. */
export function isJsonObject(value: unknown): value is JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isJsonArray(value: unknown): value is JsonArray {
  return Array.isArray(value);
}

/** Deep check: every nested value is a JSON value (finite numbers, plain objects, no cycles deeper than the limit). */
export function isJson(value: unknown): value is Json {
  return isJsonAt(value, 0);
}

function isJsonAt(value: unknown, depth: number): boolean {
  if (isJsonPrimitive(value)) return true;
  if (depth >= MAX_JSON_DEPTH) return false;
  if (isJsonArray(value)) return value.every((item) => isJsonAt(item, depth + 1));
  if (isJsonObject(value)) return Object.values(value).every((item) => isJsonAt(item, depth + 1));
  return false;
}

export function hasOwn(object: JsonObject, key: string): boolean {
  return Object.hasOwn(object, key);
}

/** Own property of a JSON object (never an inherited member such as `constructor`). */
export function getProp(object: JsonObject, key: string): Json | undefined {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

export function getString(object: JsonObject, key: string): string | undefined {
  const value = getProp(object, key);
  return isString(value) ? value : undefined;
}

export function getObject(object: JsonObject, key: string): JsonObject | undefined {
  const value = getProp(object, key);
  return isJsonObject(value) ? value : undefined;
}

export function getArray(object: JsonObject, key: string): JsonArray | undefined {
  const value = getProp(object, key);
  return isJsonArray(value) ? value : undefined;
}

/**
 * Assign an own enumerable data property; safe for keys such as `__proto__`. Only `__proto__` is an accessor on
 * `Object.prototype`, so every other key is assigned directly (the same own data property, several times faster than
 * `defineProperty`, which dominated building large values).
 */
export function setOwn(target: MutableJsonObject, key: string, value: Json): void {
  if (key === '__proto__')
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  else target[key] = value;
}

/** Build an object from entries in order, with `setOwn` semantics. */
export function objectFromEntries(entries: Iterable<readonly [string, Json]>): JsonObject {
  const out: MutableJsonObject = {};
  for (const [key, value] of entries) setOwn(out, key, value);
  return out;
}
