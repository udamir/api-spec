// Value equality of JSON values (`const`, `enum`, `uniqueItems`) and string length in code points (`maxLength`,
// `minLength`).

import { equal as jsonEqual } from "json-crawl"

/**
 * Value equality as Ajv's `const`, `enum` and `uniqueItems` compare JSON values: primitives by value (`NaN` equals
 * `NaN`, `0` equals `-0`), arrays by index, objects by their own enumerable keys in any order. Any depth compares
 * without a stack overflow. Known deviation from Ajv: prototypes are not compared, so objects with different
 * prototypes (`Object.create(null)` and `{}`) compare equal.
 */
export const equal = (a: unknown, b: unknown): boolean => jsonEqual(a, b)

/** Length in Unicode code points: a high surrogate followed by a low surrogate counts once, a lone surrogate once. */
export const ucs2length = (str: string): number => {
  let length = str.length
  for (let i = 1; i < str.length; i++)
    if ((str.charCodeAt(i) & 0xfc00) === 0xdc00 && (str.charCodeAt(i - 1) & 0xfc00) === 0xd800) length--
  return length
}
