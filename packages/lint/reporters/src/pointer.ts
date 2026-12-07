// Spectral's `printPath(path, PrintStyle.EscapedPointer)`: @stoplight/json `pathToPointer` over decoded segments.

import { escapePointerToken, unescapePointerToken, type JsonPath } from "@api-spec/lint-core"

/**
 * The characters @stoplight/json leaves unencoded. Its class is written with en dashes (`A–Z0–9`), so it keeps
 * `a`–`z`, `A`, `Z`, `0`, `9` and `–` literally, not the ranges; `encodeURIComponent` leaves the other letters and
 * digits unchanged anyway. Lone surrogates are kept too.
 */
const ENCODABLE = /[^a-zA\u2013Z0\u20139_.!~*'()/\-\u{D800}-\u{DFFF}]/gu

const encodeSegment = (segment: string | number): string =>
  typeof segment === "number"
    ? String(segment)
    : escapePointerToken(unescapePointerToken(segment)).replace(ENCODABLE, encodeURIComponent)

/** `#` for the root, else `#/` and the URI-encoded tokens. */
export const escapedPointer = (path: JsonPath): string =>
  path.length === 0 ? "#" : `#/${path.map(encodeSegment).join("/")}`
