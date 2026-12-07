// Local `$ref` pointers as api-ref-bundler 1.1.0 reads them (`parseTokens`, `walkTokens`, `isRefNode`; MIT): what the
// followed walk, its reference decisions and the pointer locations share.

import { hasOwn, isObjectLike } from "@api-spec/lint-core"

const ARRAY_INDEX = /^(?:0|[1-9]\d*)$/
const INVALID_ESCAPE = /~(?![01])/
const UNSAFE = new Set(["__proto__", "constructor", "prototype"])

/** A `$ref` object (api-ref-bundler's `isRefNode`): an object, not an array, with an own string `$ref`. */
export const isRefNode = (value: unknown): value is { readonly $ref: string } =>
  isObjectLike(value) &&
  !Array.isArray(value) &&
  hasOwn(value, "$ref") &&
  typeof Reflect.get(value, "$ref") === "string"

const tokenCache = new Map<string, readonly string[] | null>()

/** api-ref-bundler's `parseTokens` of a local `$ref` (`#` and a JSON pointer); undefined for any other `$ref`. */
export const localTokens = (ref: string): readonly string[] | undefined => {
  let tokens = tokenCache.get(ref)
  if (tokens === undefined) {
    // bounded: a document's distinct `$ref`s are few; start over past this size
    if (tokenCache.size > 4096) tokenCache.clear()
    tokenCache.set(ref, (tokens = parseLocal(ref) ?? null))
  }
  return tokens ?? undefined
}

const parseLocal = (ref: string): string[] | undefined => {
  if (!ref.startsWith("#")) return undefined
  const pointer = ref.slice(1)
  if (pointer === "") return []
  if (!pointer.startsWith("/")) return undefined
  const tokens: string[] = []
  for (const raw of pointer.slice(1).split("/")) {
    const token = decoded(raw)
    if (token === undefined) return undefined
    tokens.push(token)
  }
  return tokens
}

const decoded = (raw: string): string | undefined => {
  let token = raw
  if (token.includes("%"))
    try {
      token = decodeURIComponent(token)
    } catch {
      return undefined
    }
  if (!token.includes("~")) return token
  return INVALID_ESCAPE.test(token) ? undefined : token.replaceAll("~1", "/").replaceAll("~0", "~")
}

/** api-ref-bundler's `walkTokens` for one token: array indexes, own members other than unsafe keys. */
export const step = (node: unknown, token: string): { readonly found: boolean; readonly value: unknown } => {
  if (Array.isArray(node))
    return ARRAY_INDEX.test(token) && Number(token) < node.length
      ? { found: true, value: node[Number(token)] }
      : NOT_FOUND
  if (isObjectLike(node) && !UNSAFE.has(token) && hasOwn(node, token))
    return { found: true, value: Reflect.get(node, token) }
  return NOT_FOUND
}

const NOT_FOUND = { found: false, value: undefined } as const
