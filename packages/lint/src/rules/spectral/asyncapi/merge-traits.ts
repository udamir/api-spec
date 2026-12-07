// spectral-rulesets' `mergeTraits`: an AsyncAPI object with its `traits` applied as JSON Merge Patches (RFC 7386).

import { isObjectLike, isPlainObject, setOwn } from "../../../core/index.ts"

/** Keys and values a `for...in` over the trait visits. */
const entriesOf = (trait: unknown): [string, unknown][] => {
  if (typeof trait === "string") return Object.keys(trait).map((key) => [key, trait.charAt(Number(key))])
  if (!isObjectLike(trait)) return []
  return Object.keys(trait).map((key) => [key, Reflect.get(trait, key)])
}

const merge = (origin: unknown, patch: unknown): unknown => {
  if (!isPlainObject(patch)) return patch
  const result: Record<string, unknown> = isPlainObject(origin) ? { ...origin } : {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) Reflect.deleteProperty(result, key)
    else setOwn(result, key, merge(result[key], value))
  }
  return result
}

/** The object with its traits merged (a shallow copy), or the object itself when it has no `traits` array. */
export const mergeTraits = (data: object): object => {
  const traits: unknown = Reflect.get(data, "traits")
  if (!Array.isArray(traits)) return data
  const list: readonly unknown[] = traits
  const merged: Record<string, unknown> = {}
  Object.assign(merged, data)
  for (const trait of list) for (const [key, value] of entriesOf(trait)) setOwn(merged, key, merge(merged[key], value))
  return merged
}
