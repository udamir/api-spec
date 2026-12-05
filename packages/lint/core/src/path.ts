// JSON paths and JSON Pointers (RFC 6901), with Spectral's printing rules for messages.

import { hasOwn, isObjectLike } from "./json.ts"
import type { JsonPath, Segment } from "./types.ts"

/** Escapes one pointer token: `~` → `~0`, `/` → `~1`. */
export const escapePointerToken = (token: string): string =>
  token.includes("~") || token.includes("/") ? token.replace(/~/g, "~0").replace(/\//g, "~1") : token

/** Unescapes one pointer token: `~1` → `/`, `~0` → `~`. */
export const unescapePointerToken = (token: string): string =>
  token.includes("~") ? token.replace(/~1/g, "/").replace(/~0/g, "~") : token

/**
 * A name as a path-tree key segment (design chapter 16 §16.4.1): JSON-pointer escaped (`~` → `~0`, `/` → `~1`) and
 * `*` → `~2`, so the key of a name can never read as a wildcard (`*`, `**`) or a prefix (`x-*`).
 */
export const escapePathKey = (name: string): string =>
  name.includes("~") || name.includes("/") || name.includes("*")
    ? name.replace(/~/g, "~0").replace(/\//g, "~1").replace(/\*/g, "~2")
    : name

/** The name of a path-tree key segment: `~1` → `/`, `~2` → `*`, `~0` → `~` (the inverse of `escapePathKey`). */
export const unescapePathKey = (segment: string): string =>
  segment.includes("~") ? segment.replace(/~1/g, "/").replace(/~2/g, "*").replace(/~0/g, "~") : segment

/** Plain JSON Pointer (`/a/b~1c`), empty string for the root. */
export const toPointer = (path: JsonPath): string => {
  let out = ""
  for (const segment of path) out += `/${escapePointerToken(String(segment))}`
  return out
}

/** Path of a plain JSON Pointer or a `#`-fragment pointer (`#/a/b`); `%`-escapes are decoded in fragments. */
export const fromPointer = (pointer: string): string[] => {
  const fragment = pointer.startsWith("#")
  const body = fragment ? pointer.slice(1) : pointer
  if (body === "") return []
  const tokens = body.slice(body.startsWith("/") ? 1 : 0).split("/")
  return tokens.map((token) => unescapePointerToken(fragment ? safeDecode(token) : token))
}

const safeDecode = (token: string): string => {
  try {
    return decodeURIComponent(token)
  } catch {
    return token
  }
}

/** URI fragment pointer as Spectral prints it (`#/paths/~1pets`), with `encodeURI` and `#` escaped. */
export const toFragmentPointer = (path: JsonPath): string => {
  if (path.length === 0) return "#"
  let out = "#"
  for (const segment of path) out += `/${encodeURI(escapePointerToken(String(segment))).replace(/#/g, "%23")}`
  return out
}

// `@stoplight/json`'s ENCODABLE_CHAR, en dashes included (`A–Z` and `0–9` are three characters each, not ranges)
// oxlint-disable-next-line no-misleading-character-class -- copied verbatim for parity
const URI_ENCODABLE = /[^a-zA–Z0–9_.!~*'()/\-\u{D800}-\u{DFFF}]/gu

const encodeUriToken = (segment: Segment): string =>
  typeof segment === "number" ? String(segment) : escapePointerToken(segment).replace(URI_ENCODABLE, encodeURIComponent)

/**
 * `@stoplight/json` 3.21.7 `pathToPointer`: a URI fragment pointer (`#/paths/~1pets`) whose tokens are escaped (`~0`,
 * `~1`), then every character `encodeURIComponent` encodes (`$`, `:`, `{`, `}`, spaces, non-ASCII, …) is
 * percent-encoded except `_.!~*'()/-`, the en dash and lone surrogates. Spectral prints result paths and matches
 * override paths with it.
 */
export const pathToPointer = (path: JsonPath): string => {
  if (path.length === 0) return "#"
  let out = "#"
  for (const segment of path) out += `/${encodeUriToken(segment)}`
  return out
}

/** Value at `path` (own members only), or `undefined`. */
export const getPath = (root: unknown, path: JsonPath): unknown => {
  let value = root
  for (const segment of path) {
    if (!isObjectLike(value) || !hasOwn(value, segment)) return undefined
    value = Reflect.get(value, segment)
  }
  return value
}

/** True when `prefix` is a prefix of `path`; segments compare as strings. */
export const isPathPrefix = (prefix: JsonPath, path: JsonPath): boolean => {
  if (prefix.length > path.length) return false
  for (let i = 0; i < prefix.length; i++) if (String(prefix[i]) !== String(path[i])) return false
  return true
}

const isNumeric = (segment: Segment): boolean => typeof segment === "number" || !Number.isNaN(Number(segment))

const printSegment = (segment: Segment, first: boolean): string => {
  if (typeof segment === "number") return `[${segment}]`
  if (segment.length === 0) return "['']"
  if (/\s/.test(segment)) return `['${segment}']`
  if (isNumeric(segment)) return `[${segment}]`
  return first ? segment : `.${segment}`
}

/** Spectral's `printPath(path, PrintStyle.Dot)`: `paths./pets.get.responses[200]`. */
export const printDotPath = (path: JsonPath): string => {
  let out = ""
  path.forEach((segment, i) => {
    out += printSegment(segment, i === 0)
  })
  return unescapePointerToken(out)
}
