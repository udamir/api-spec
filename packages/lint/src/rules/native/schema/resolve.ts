// Local `$ref` resolution on the bundle, as Redocly's `resolve` answers it for the schema rules: the target of a
// reference chain, and the composed references (a `$ref` with sibling keywords) the chain passes through.

import { isPlainObject, type JsonObject, type JsonPath } from "../../../core/index.ts"
import { pointerToPath } from "../../spectral/pointer.ts"

/** An object with a `$ref` member. */
export const isRef = (value: unknown): value is JsonObject => isPlainObject(value) && typeof value["$ref"] === "string"

/** A `$ref` written with other members (a composed reference in JSON Schema 2019-09+). */
export const isComposedRef = (value: unknown): value is JsonObject => isRef(value) && Object.keys(value).length > 1

export interface ResolvedRef {
  /** The target; undefined when the chain cannot be followed (external, missing, cyclic). */
  readonly value: unknown
  readonly path: JsonPath | undefined
  /** Composed references after the first one on the way to the target. */
  readonly chain: readonly JsonObject[]
}

const MAX_HOPS = 64

const unresolved = (chain: readonly JsonObject[]): ResolvedRef => ({ value: undefined, path: undefined, chain })

/** The value at a path (own members only); undefined when the path leaves the document. */
export const valueAt = (root: unknown, path: readonly (string | number)[]): unknown => {
  let value = root
  for (const segment of path) {
    if (!(isPlainObject(value) || Array.isArray(value)) || !Object.hasOwn(value, segment)) return undefined
    const next: unknown = Reflect.get(value, segment)
    value = next
  }
  return value
}

const targetPath = (ref: string): string[] | undefined => {
  if (!ref.startsWith("#")) return undefined
  try {
    return pointerToPath(ref)
  } catch {
    return undefined
  }
}

/** Follows the local references from `value`; a value that is not a reference is its own target. */
export const resolveRef = (root: unknown, value: unknown, path?: JsonPath): ResolvedRef => {
  const chain: JsonObject[] = []
  let current = value
  let currentPath = path
  for (let hops = 0; isRef(current); hops++) {
    if (hops > 0 && isComposedRef(current)) chain.push(current)
    const next = hops < MAX_HOPS ? targetPath(String(current["$ref"])) : undefined
    if (next === undefined) return unresolved(chain)
    current = valueAt(root, next)
    currentPath = next
    if (current === undefined) return unresolved(chain)
  }
  return { value: current, path: currentPath, chain }
}
