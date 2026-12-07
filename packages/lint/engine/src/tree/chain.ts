// Local `$ref`s of the walked data as the kind walk follows them (the model's semantics): the `$ref` of a reference
// object, and a reference resolved through chains of references (at most 64 steps) to the target and where it is
// written.

import { getProp, hasOwn, isObjectLike, type JsonPath, unescapePointerToken } from "@api-spec/lint-core"

const MAX_CHAIN = 64

/** The `$ref` of a reference object; with `siblings`, a `$ref` next to other members is no reference. */
export const refOf = (value: object, siblings: boolean): string | undefined => {
  const ref = getProp(value, "$ref")
  if (typeof ref !== "string") return undefined
  if (siblings) for (const key in value) if (key !== "$ref" && hasOwn(value, key)) return undefined
  return ref
}

/** A resolved local reference: the target, where it is written, and the object it is a member of. */
export interface Resolved {
  readonly value: unknown
  readonly path: JsonPath
  readonly container: unknown
}

/** A local reference resolved through reference chains (at most 64 steps); null when it does not resolve. */
export const resolveChain = (root: unknown, ref: string, siblings: boolean): Resolved | null => {
  let current: string | undefined = ref
  for (let step = 0; step < MAX_CHAIN && current?.startsWith("#"); step++) {
    const path = fragmentPath(current)
    // the container is the root for the root itself (`#`)
    let container: unknown = root
    let value: unknown = root
    for (const segment of path) {
      if (!isObjectLike(value) || !hasOwn(value, segment)) return null
      container = value
      value = Reflect.get(value, segment)
    }
    if (value === undefined) return null
    current = isObjectLike(value) ? refOf(value, siblings) : undefined
    if (current === undefined) return { value, path, container }
  }
  return null
}

/**
 * The path of a `#`-fragment pointer, as core's `fromPointer`: each token `%`-decoded (kept as written when malformed),
 * then unescaped (`~1`, `~0`); tokens with neither `%` nor `~` (almost all) are kept as they are.
 */
const fragmentPath = (pointer: string): string[] => {
  const body = pointer.slice(1)
  if (body === "") return []
  const tokens = body.slice(body.startsWith("/") ? 1 : 0).split("/")
  for (let i = 0; i < tokens.length; i++) {
    /* v8 ignore next -- the index is below the token count */
    const token = tokens[i] ?? ""
    if (token.includes("%")) tokens[i] = unescapePointerToken(safeDecode(token))
    else if (token.includes("~")) tokens[i] = unescapePointerToken(token)
  }
  return tokens
}

const safeDecode = (token: string): string => {
  try {
    return decodeURIComponent(token)
  } catch {
    return token
  }
}
