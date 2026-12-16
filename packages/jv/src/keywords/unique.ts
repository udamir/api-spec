// `uniqueItems` without item types: the reference check compares every pair with deep `equal`, from the last item down
// (`for (i = n; i--;) for (j = i; j--;)`), and reports the first pair it finds: the largest `i` that has an equal
// item before it, and the largest such `j`. That is quadratic (a 200,000-value `enum` checked against the meta-schema
// takes minutes); long arrays get the same pair from one pass over canonical keys, which are equal exactly when
// `equal` says so for JSON values (arrays, plain or null-prototype objects, which compare alike, strings, numbers with
// NaN equal to NaN and 0 to -0, booleans, null). An item of any other kind keeps the pairwise search.

import { equal } from "../core/equal.ts"

/** Below this length the pairwise search is cheaper than building keys. */
const PAIRWISE = 64

const pairwise = (data: readonly unknown[]): readonly [number, number] | null => {
  for (let i = data.length; i--;) for (let j = i; j--;) if (equal(data[i], data[j])) return [i, j]
  return null
}

/** The canonical key of a JSON value, or `undefined` for a value `equal` compares otherwise. */
export const canonicalKey = (value: unknown): string | undefined => {
  if (typeof value === "string") return JSON.stringify(value)
  if (typeof value === "number") return value === 0 ? "0" : String(value)
  if (typeof value === "boolean") return value ? "t" : "f"
  if (value === null) return "n"
  return typeof value === "object" ? containerKey(value) : undefined
}

const containerKey = (value: object): string | undefined => {
  if (Array.isArray(value)) return arrayKey(value)
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return undefined
  const keys = Object.keys(value).sort()
  let out = "{"
  for (const key of keys) {
    const member = canonicalKey(Reflect.get(value, key))
    if (member === undefined) return undefined
    out += `${JSON.stringify(key)}:${member},`
  }
  return `${out}}`
}

const arrayKey = (value: readonly unknown[]): string | undefined => {
  if (Object.getPrototypeOf(value) !== Array.prototype) return undefined
  let out = "["
  for (let i = 0; i < value.length; i++) {
    const member = canonicalKey(value[i])
    if (member === undefined) return undefined
    out += `${member},`
  }
  return `${out}]`
}

/** The first duplicate pair `[i, j]` (`j < i`) of an array in the pairwise search order, or `null`. */
export const duplicatePair = (data: readonly unknown[]): readonly [number, number] | null =>
  data.length < PAIRWISE ? pairwise(data) : byKeys(data)

/** One pass: the last item that repeats an earlier one, with that earlier item's last index. */
const byKeys = (data: readonly unknown[]): readonly [number, number] | null => {
  const last = new Map<string, number>()
  let found: readonly [number, number] | null = null
  for (let i = 0; i < data.length; i++) {
    const key = canonicalKey(data[i])
    if (key === undefined) return pairwise(data)
    const j = last.get(key)
    if (j !== undefined) found = [i, j]
    last.set(key, i)
  }
  return found
}
