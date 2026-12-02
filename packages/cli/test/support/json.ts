/** JSON fixtures and arbitraries for tests: typed through the production guards, never by assertion. */
import fc from 'fast-check';
import { isJson, isJsonObject, type Json, type JsonObject } from '../../src/util/index.ts';

/** Parse JSON text into a typed value (throws on anything that is not JSON). */
export function json(text: string): Json {
  const value: unknown = JSON.parse(text);
  if (!isJson(value)) throw new Error('not JSON');
  return value;
}

/** Narrow a fixture to an object (throws otherwise). */
export function object(value: unknown): JsonObject {
  if (!isJsonObject(value) || !isJson(value)) throw new Error('not a JSON object');
  return value;
}

/** Any JSON value, typed as `Json`. */
export function jsonArbitrary(constraints: fc.JsonSharedConstraints = {}): fc.Arbitrary<Json> {
  return fc.jsonValue(constraints).map((value) => {
    if (!isJson(value)) throw new Error('fast-check produced a non-JSON value');
    return value;
  });
}
