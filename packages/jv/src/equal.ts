// Value equality and string length as Ajv computes them: fast-deep-equal (const, enum, uniqueItems) and ucs2length
// (maxLength, minLength: surrogate pairs count as one character).

import { getProp, isObjectLike, itemAt } from "@fast-lint/core"

const equalArrays = (a: readonly unknown[], b: readonly unknown[]): boolean => {
  let i = a.length
  if (i !== b.length) return false
  while (i-- !== 0) if (!equal(a[i], b[i])) return false
  return true
}

const equalObjects = (a: object, b: object): boolean => {
  const keys = Object.keys(a)
  let i = keys.length
  if (i !== Object.keys(b).length) return false
  while (i-- !== 0) if (!Object.prototype.hasOwnProperty.call(b, itemAt(keys, i))) return false
  i = keys.length
  while (i-- !== 0) {
    const key = itemAt(keys, i)
    if (!equal(getProp(a, key), getProp(b, key))) return false
  }
  return true
}

/** fast-deep-equal 3.1.3 on JSON values: prototypes must match, `NaN` equals `NaN`. */
export const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (isObjectLike(a) && isObjectLike(b)) {
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
    if (Array.isArray(a) && Array.isArray(b)) return equalArrays(a, b)
    return equalObjects(a, b)
  }
  return Number.isNaN(a) && Number.isNaN(b)
}

/** Length in Unicode code points, as Ajv's `ucs2length`. */
export const ucs2length = (str: string): number => {
  const len = str.length
  let length = 0
  let pos = 0
  while (pos < len) {
    length++
    const value = str.charCodeAt(pos++)
    if (value >= 0xd800 && value <= 0xdbff && pos < len && (str.charCodeAt(pos) & 0xfc00) === 0xdc00) pos++
  }
  return length
}
