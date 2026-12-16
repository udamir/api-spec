// Paths and JSON Pointers. A pointer is RFC 6901: `""` is the whole document, every other pointer is a sequence of
// `/`-prefixed reference tokens in which `~` is written `~0` and `/` is written `~1`. In a URI fragment (RFC 6901
// section 6) the pointer follows `#` and its characters outside the fragment set of RFC 3986 (section 3.5: unreserved
// characters, sub-delimiters, `:`, `@`, `/`, `?` and percent-encoded octets) are percent-encoded as UTF-8.

import type { JsonPath } from "./types.ts"

/** A reference token of a pointer: `~` as `~0`, `/` as `~1` (RFC 6901 section 3). */
export const escapePointerToken = (token: string): string =>
  token.includes("~") || token.includes("/") ? token.replaceAll("~", "~0").replaceAll("/", "~1") : token

/** The key a reference token names: `~1` is `/`, then `~0` is `~` (RFC 6901 section 4: in this order). */
export const unescapePointerToken = (token: string): string =>
  token.includes("~") ? token.replaceAll("~1", "/").replaceAll("~0", "~") : token

/** A key in a path pattern: escaped as a pointer token, and `*` (a wildcard there) as `~2`. */
export const escapePathKey = (name: string): string => escapePointerToken(name).replaceAll("*", "~2")

/** The key a path-pattern segment names (`escapePathKey` reversed). */
export const unescapePathKey = (segment: string): string =>
  segment.includes("~") ? segment.replaceAll("~1", "/").replaceAll("~2", "*").replaceAll("~0", "~") : segment

/** The JSON Pointer of a path: `""` for the root, else `/token` per segment. */
export const toPointer = (path: JsonPath): string => {
  let pointer = ""
  for (const segment of path) pointer += `/${escapePointerToken(String(segment))}`
  return pointer
}

/** A percent-encoded text decoded; text that is not valid percent-encoded UTF-8 is kept as written. */
const percentDecoded = (text: string): string => {
  if (!text.includes("%")) return text
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * The path of a pointer, as written in a document (`/a/b`) or as a URI fragment (`#/a/b`, percent-decoded first).
 * `""` and `#` are the root. A pointer without its leading `/` is read as if it had one.
 */
export const fromPointer = (pointer: string): string[] => {
  const fragment = pointer.startsWith("#")
  const text = fragment ? percentDecoded(pointer.slice(1)) : pointer
  if (text === "") return []
  return (text.startsWith("/") ? text.slice(1) : text).split("/").map(unescapePointerToken)
}

/** Characters a URI fragment holds as written (RFC 3986 section 3.5), besides ASCII letters and digits. */
const FRAGMENT_SAFE = new Set("-._~!$&'()*+,;=:@/?")

const isFragmentSafe = (code: number, char: string): boolean =>
  (code >= 0x30 && code <= 0x39) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x61 && code <= 0x7a) ||
  FRAGMENT_SAFE.has(char)

/** A text percent-encoded for a URI fragment: UTF-8 octets of every character outside the fragment set. */
const encodeFragment = (text: string): string => {
  let out = ""
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (code < 0x80 && isFragmentSafe(code, char)) out += char
    // a lone surrogate has no UTF-8 form: the replacement character stands for it
    else out += char.length === 1 && code >= 0xd800 && code <= 0xdfff ? "%EF%BF%BD" : encodeURIComponent(char)
  }
  return out
}

/**
 * The URI fragment of a path (RFC 6901 section 6): `#` and its pointer, percent-encoded per RFC 3986
 * (`#/paths/~1pets~1%7Bid%7D`).
 */
export const toFragmentPointer = (path: JsonPath): string => `#${encodeFragment(toPointer(path))}`

/** The value at a path: own members of objects, elements of arrays; undefined where a segment is missing. */
export const getPath = (root: unknown, path: JsonPath): unknown => {
  let value = root
  for (const segment of path) {
    if (typeof value !== "object" || value === null) return undefined
    const key = String(segment)
    if (!Object.hasOwn(value, key)) return undefined
    value = Reflect.get(value, key)
  }
  return value
}

/** True when `path` starts with every segment of `prefix` (segments compared as strings). */
export const isPathPrefix = (prefix: JsonPath, path: JsonPath): boolean => {
  if (prefix.length > path.length) return false
  for (let i = 0; i < prefix.length; i++) if (String(prefix[i]) !== String(path[i])) return false
  return true
}
