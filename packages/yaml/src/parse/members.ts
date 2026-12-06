// Mapping members of the data parse: a member stored as an own data property (`__proto__` too, never the
// prototype), duplicate keys by policy, and merge keys (`<<`): the merged members fill the keys the mapping does not
// have yet, in source order (the first source wins), and a key written after the merge replaces the merged value.

export type Mapping = Record<string, unknown>

/** Duplicate-key policies. */
export const DUPLICATE_ERROR = 0
export const DUPLICATE_FIRST = 1
export const DUPLICATE_LAST = 2

/** Stores `value` at `key` as an own data property (a `__proto__` key too). */
export const store = (map: Mapping, key: string, value: unknown): void => {
  if (key === "__proto__")
    Object.defineProperty(map, key, { value, writable: true, enumerable: true, configurable: true })
  else map[key] = value
}

const isMapping = (value: unknown): value is Mapping =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Adds the members of `source` that `map` does not have; records them in `merged` (they stay overridable). */
const mergeOne = (map: Mapping, source: Mapping, merged: Set<string>): void => {
  for (const key of Object.keys(source)) {
    if (Object.hasOwn(map, key)) continue
    store(map, key, source[key])
    merged.add(key)
  }
}

/**
 * Merges the value of a `<<` key (a mapping, or a sequence of mappings) into `map`; false when it is neither.
 * `merged` collects the keys it added.
 */
export const merge = (map: Mapping, value: unknown, merged: Set<string>): boolean => {
  if (isMapping(value)) {
    mergeOne(map, value, merged)
    return true
  }
  if (!Array.isArray(value) || !value.every(isMapping)) return false
  for (const source of value) mergeOne(map, source, merged)
  return true
}
