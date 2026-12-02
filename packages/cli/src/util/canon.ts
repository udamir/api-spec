/**
 * Canonical ordering and hashing (AD §16.4): code-point order, never locale order; canonical JSON for digests.
 */
import { createHash } from 'node:crypto';
import { isJsonArray, isJsonObject, type Json } from './guards.ts';

/** Lower-case hexadecimal SHA-256 digest. */
export type Sha256 = string;

const SURROGATE_MIN = 0xd800;
const SURROGATE_MAX = 0xdfff;
const PRIVATE_USE_MIN = 0xe000;

/**
 * Maps a UTF-16 code unit so that comparing mapped units gives code-point order for well-formed strings:
 * surrogates (code points above U+FFFF) must sort after U+E000..U+FFFF.
 */
function unitRank(unit: number): number {
  if (unit >= SURROGATE_MIN && unit <= SURROGATE_MAX) return unit + 0x2000;
  return unit >= PRIVATE_USE_MIN ? unit - 0x800 : unit;
}

/** Compares two strings by Unicode code point; the result is negative, zero or positive. */
export function codePointCompare(a: string, b: string): number {
  if (a === b) return 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) return unitRank(x) - unitRank(y);
  }
  return a.length - b.length;
}

/** A new array sorted by code point of each item (or of `key(item)`); the sort is stable. */
export function sortCodePoint(items: Iterable<string>): string[];
export function sortCodePoint<T>(items: Iterable<T>, key: (item: T) => string): T[];
export function sortCodePoint<T>(items: Iterable<T>, key?: (item: T) => string): T[] {
  const keyOf = key ?? ((item: T) => String(item));
  return [...items].sort((a, b) => codePointCompare(keyOf(a), keyOf(b)));
}

/**
 * Canonical JSON text: object members sorted by code point, no whitespace, numbers in ECMAScript form
 * (RFC 8785 with code-point instead of UTF-16 member order). Equal JSON values give equal text.
 */
export function canonicalJson(value: Json): string {
  if (isJsonArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isJsonObject(value)) {
    const members = sortCodePoint(Object.entries(value), ([key]) => key).map(
      ([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`,
    );
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256(data: string | Uint8Array): Sha256 {
  return createHash('sha256').update(data).digest('hex');
}
