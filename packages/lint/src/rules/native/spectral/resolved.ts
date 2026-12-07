// Spectral's resolved tree read on the bundle without building it: a place of the resolved tree is the value its path
// reaches (each local `$ref` on the way, and at the end, replaced by its target, as the cut-mode dereference replaces
// it) and the bundle path where that value is written. A report at that bundle path maps to the origin the resolved
// path maps to, so these rules report where Spectral's rules on the resolved tree report.

import { getProp, isObjectLike, isPlainObject, type JsonPath, type Segment } from "../../../core/index.ts"
import { pointerToPath } from "../../spectral/pointer.ts"

/** A place of the resolved tree: its value and the bundle path where the value is written. */
export interface Place {
  readonly value: unknown
  readonly path: JsonPath
}

/** The bundle path of a local `$ref`, or undefined for another reference or a malformed pointer. */
const targetPath = (ref: string): JsonPath | undefined => {
  if (!ref.startsWith("#")) return undefined
  try {
    return pointerToPath(ref)
  } catch {
    return undefined
  }
}

/** The value at a bundle path (own members only), or undefined. */
const valueAt = (root: unknown, path: JsonPath): unknown => {
  let value = root
  for (const segment of path) {
    if (!isObjectLike(value) || !Object.hasOwn(value, segment)) return undefined
    value = Reflect.get(value, segment)
  }
  return value
}

/** The `$ref` of a reference object, or undefined. */
const refOf = (value: unknown): string | undefined => {
  if (!isPlainObject(value)) return undefined
  const ref = value["$ref"]
  return typeof ref === "string" ? ref : undefined
}

/**
 * The place a value of the bundle stands for in the resolved tree: the target of its chain of local references, or
 * the value itself when it is no reference or the chain cannot be followed (missing, external, looping: the resolved
 * tree keeps such a reference as written).
 */
export const resolve = (root: unknown, value: unknown, path: JsonPath): Place => {
  const first = refOf(value)
  return first === undefined ? { value, path } : follow(root, { value, path }, first)
}

/** Follows a chain of references from a reference object (`ref` its `$ref`). */
const follow = (root: unknown, written: Place, first: string): Place => {
  let current = written
  const seen = new Set<unknown>()
  for (let ref: string | undefined = first; ref !== undefined; ref = refOf(current.value)) {
    seen.add(current.value)
    const target = targetPath(ref)
    const next = target === undefined ? undefined : valueAt(root, target)
    if (target === undefined || next === undefined || seen.has(next)) return written
    current = { value: next, path: target }
  }
  return current
}

/** An own member of a place's value, resolved; undefined when there is none. */
export const member = (root: unknown, place: Place, key: Segment): Place | undefined => {
  const { value } = place
  if (!isObjectLike(value) || !Object.hasOwn(value, key)) return undefined
  return resolve(root, getProp(value, key), [...place.path, key])
}

/** The members of an object or the items of an array (JSONPath's `[*]`), resolved, with their keys. */
export const members = (root: unknown, place: Place): (Place & { readonly key: Segment })[] => {
  const { value } = place
  if (Array.isArray(value))
    return value.map((item: unknown, i) => ({ ...resolve(root, item, [...place.path, i]), key: i }))
  if (!isObjectLike(value)) return []
  return Object.keys(value).map((key) => ({ ...resolve(root, getProp(value, key), [...place.path, key]), key }))
}

/** The places a chain of member names reaches (`[*]` written as `"*"` takes every member). */
export const placesAt = (root: unknown, from: Place, steps: readonly (string | readonly string[])[]): Place[] => {
  let places: Place[] = [from]
  for (const step of steps) {
    places = places.flatMap((place) => {
      if (step === "*") return members(root, place)
      const keys = typeof step === "string" ? [step] : step
      return keys.flatMap((key) => member(root, place, key) ?? [])
    })
  }
  return places
}

/** The document's place: the bundle root, followed when the root itself is a reference. */
export const rootPlace = (root: unknown): Place => resolve(root, root, [])
