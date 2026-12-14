// JSON values for the example engine: member reads, JSON Pointers (RFC 6901) and their URI fragment form (RFC 6901
// section 6, with the percent-decoding of RFC 3986), local `$ref` chains, and the short value texts of messages.
// `pointerToPath` reproduces the fragment decoding of @stoplight/json 3.21.7; written from the RFCs and black-box tests
// against that package (test/examples/json.differential.test.ts).

import { escapePointerToken, isObjectLike, isPlainObject, type JsonObject, type JsonPath } from "../base.ts"

/** The member `key` of an object or array, inherited members included (a plain property read). */
export const read = (value: object, key: string | number): unknown => Reflect.get(value, key)

/** The JSON Pointer of a path: `/` before every token, `~` and `/` in tokens escaped; the root is `""`. */
export const toPointer = (path: JsonPath): string => {
  let pointer = ""
  for (const segment of path) pointer += `/${typeof segment === "number" ? segment : escapePointerToken(segment)}`
  return pointer
}

const hasOwn = (value: object, key: string | number): boolean => Object.prototype.hasOwnProperty.call(value, key)

/** The value at `path` below `root`, through own members of objects and arrays only; `undefined` when missing. */
export const getPath = (root: unknown, path: JsonPath): unknown => {
  let node = root
  for (const segment of path) {
    if (!isObjectLike(node) || !hasOwn(node, segment)) return undefined
    node = Reflect.get(node, segment)
  }
  return node
}

const HASH_REQUIRED = "Invalid JSON Pointer syntax; URI fragment identifiers must begin with a hash."
const BAD_SYNTAX = "Invalid JSON Pointer syntax."
const PERCENT_ESCAPE = /%[0-9a-f]{2}/gi

/**
 * Percent-decodes one token (RFC 3986 section 2.1). When the whole token is not valid UTF-8 once decoded, every
 * escape that decodes alone (an ASCII octet) is decoded and the others are kept as written.
 */
const percentDecode = (token: string): string => {
  if (!token.includes("%")) return token
  try {
    return decodeURIComponent(token)
  } catch {
    return token.replace(PERCENT_ESCAPE, (escape) => {
      try {
        return decodeURIComponent(escape)
      } catch {
        return escape
      }
    })
  }
}

/** Unescapes one pointer token (RFC 6901 section 4): `~1` → `/`, then `~0` → `~`. */
const unescapeToken = (token: string): string =>
  token.includes("~") ? token.replace(/~1/g, "/").replace(/~0/g, "~") : token

/**
 * The path of a URI fragment JSON Pointer (`#`, `#/a/b`); tokens are percent-decoded, then unescaped. Throws a
 * URIError when the text does not start with `#`, or when the pointer after it is neither empty nor starts with `/`.
 */
export const pointerToPath = (pointer: string): string[] => {
  if (!pointer.startsWith("#")) throw new URIError(HASH_REQUIRED)
  if (pointer.length === 1) return []
  if (pointer[1] !== "/") throw new URIError(BAD_SYNTAX)
  return pointer
    .slice(2)
    .split("/")
    .map((token) => unescapeToken(percentDecode(token)))
}

/** True for a Reference Object: a plain object whose `$ref` is a string. */
export const isRef = (value: unknown): value is JsonObject => isPlainObject(value) && typeof value["$ref"] === "string"

/** The value at `path` below `root`, through own members of objects and arrays only; `undefined` when missing. */
export const valueAt = (root: unknown, path: readonly (string | number)[]): unknown => getPath(root, path)

/** The path of a local reference (`#/a/b`); `undefined` for any other reference text. */
export const targetPath = (ref: string): string[] | undefined => {
  if (!ref.startsWith("#")) return undefined
  try {
    return pointerToPath(ref)
  } catch {
    return undefined
  }
}

export interface ResolvedRef {
  /** The target; undefined when the chain cannot be followed (external, missing, cyclic). */
  readonly value: unknown
  readonly path: JsonPath | undefined
}

const UNRESOLVED: ResolvedRef = { value: undefined, path: undefined }

/** The most references one chain may follow; a longer chain, a cyclic one included, stays unresolved. */
const MAX_HOPS = 64

/**
 * Follows the local reference chain from `value` to the first value that is not a reference. `path` is the
 * location of `value`; the result's path is that of the last target (or `path` when `value` is no reference).
 */
export const resolveRef = (root: unknown, value: unknown, path?: JsonPath): ResolvedRef => {
  let current = value
  let at = path
  for (let hops = 0; isRef(current); hops++) {
    if (hops === MAX_HOPS) return UNRESOLVED
    const target = targetPath(String(current["$ref"]))
    if (target === undefined) return UNRESOLVED
    current = valueAt(root, target)
    if (current === undefined) return UNRESOLVED
    at = target
  }
  return { value: current, path: at }
}

/** A value as a message template prints it: arrays joined with commas (null and undefined items empty). */
export const templateText = (value: unknown): string => {
  if (Array.isArray(value)) return value.map((item: unknown) => (item == null ? "" : templateText(item))).join(",")
  return isObjectLike(value) ? "[object Object]" : String(value)
}

const QUOTE_LIMIT = 60

/** Cuts a text longer than 60 UTF-16 code units to its first 59 and an ellipsis. */
const cut = (text: string): string => (text.length > QUOTE_LIMIT ? `${text.slice(0, QUOTE_LIMIT - 1)}…` : text)

/** A short JSON text of a value for messages: strings quoted, long texts cut. */
export const quote = (value: unknown): string => {
  if (typeof value === "string") return JSON.stringify(cut(value))
  const text: unknown = JSON.stringify(value)
  return cut(typeof text === "string" ? text : String(value))
}
