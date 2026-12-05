// JSON helpers of the example engine: paths and pointers (with @stoplight/json 3.21.7's `pointerToPath` as Spectral
// and Redocly's rules decode references), local `$ref` resolution on the bundle, and how values print in messages.

import { escapePointerToken, isObjectLike, isPlainObject, type JsonObject, type JsonPath } from "../base.ts"

/** Member as JavaScript reads it (`value[key]`, inherited members included). */
export const read = (value: object, key: string | number): unknown => {
  const member: unknown = Reflect.get(value, key)
  return member
}

/** Plain JSON Pointer (`/a/b~1c`), empty string for the root. */
export const toPointer = (path: JsonPath): string => {
  let out = ""
  for (const segment of path) out += `/${escapePointerToken(String(segment))}`
  return out
}

/** Value at `path` (own members only, arrays included), or `undefined`. */
export const getPath = (root: unknown, path: JsonPath): unknown => {
  let value = root
  for (const segment of path) {
    if (!isObjectLike(value) || !Object.hasOwn(value, segment)) return undefined
    value = read(value, segment)
  }
  return value
}

const PERCENT_ENCODING_OCTET = /%[0-9a-f]+/gi

const safeDecode = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** URI-decodes a pointer (each `%xx` run separately when the whole fails), then `~1` → `/` and `~0` → `~`. */
const decodePointer = (pointer: string): string => {
  let decoded: string
  try {
    decoded = decodeURIComponent(pointer)
  } catch {
    decoded = pointer.replace(PERCENT_ENCODING_OCTET, safeDecode)
  }
  return decoded.split("~1").join("/").split("~0").join("~")
}

/** The path of a `#`-fragment pointer; throws `URIError` for other text, as `decodeUriFragmentIdentifier` does. */
export const pointerToPath = (pointer: string): string[] => {
  if (!pointer.startsWith("#"))
    throw new URIError("Invalid JSON Pointer syntax; URI fragment identifiers must begin with a hash.")
  if (pointer.length === 1) return []
  if (pointer[1] !== "/") throw new URIError("Invalid JSON Pointer syntax.")
  return pointer.slice(2).split("/").map(decodePointer)
}

/** An object with a `$ref` member. */
export const isRef = (value: unknown): value is JsonObject => isPlainObject(value) && typeof value["$ref"] === "string"

/** The value at a path (own members of plain objects and arrays only); undefined when the path leaves the document. */
export const valueAt = (root: unknown, path: readonly (string | number)[]): unknown => {
  let value = root
  for (const segment of path) {
    if (!(isPlainObject(value) || Array.isArray(value)) || !Object.hasOwn(value, segment)) return undefined
    value = read(value, segment)
  }
  return value
}

/** The local reference path of a `$ref` text, or undefined (external, not a pointer). */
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

const MAX_HOPS = 64

const UNRESOLVED: ResolvedRef = { value: undefined, path: undefined }

/** Follows the local references from `value`; a value that is not a reference is its own target. */
export const resolveRef = (root: unknown, value: unknown, path?: JsonPath): ResolvedRef => {
  let current = value
  let currentPath = path
  for (let hops = 0; isRef(current); hops++) {
    const next = hops < MAX_HOPS ? targetPath(String(current["$ref"])) : undefined
    if (next === undefined) return UNRESOLVED
    current = valueAt(root, next)
    currentPath = next
    if (current === undefined) return UNRESOLVED
  }
  return { value: current, path: currentPath }
}

/** A value as a JavaScript template literal prints it (`${value}`): arrays joined by commas, objects as tags. */
export const templateText = (value: unknown): string => {
  if (Array.isArray(value))
    return value.map((item: unknown) => (item === null || item === undefined ? "" : templateText(item))).join(",")
  if (typeof value === "object" && value !== null) return "[object Object]"
  return String(value)
}

/** Longest quoted value a message prints (longer strings are cut with an ellipsis inside the quotes). */
const MAX_VALUE = 60

/** A name or value as a native message names it: a string in double quotes (JSON escapes), else JSON. */
export const quote = (value: unknown): string => {
  if (typeof value === "string")
    return JSON.stringify(value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE - 1)}…` : value)
  const json: string | undefined = JSON.stringify(value)
  // oxlint-disable-next-line typescript/no-base-to-string -- undefined, functions and symbols print as text
  return json === undefined ? String(value) : json.length > MAX_VALUE ? `${json.slice(0, MAX_VALUE - 1)}…` : json
}
