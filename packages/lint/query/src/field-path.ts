// lodash's `toPath` for strings: Spectral's `then.field` paths and the paths nimma's jsonpath-plus fallback reports.

import type { Segment } from "@api-spec/lint-core"

/** lodash's `rePropName`: a name, a bracketed number or quoted string, or an empty name between separators. */
const PROP_NAME = /[^.[\]]+|\[(?:(-?\d+(?:\.\d+)?)|(["'])((?:(?!\2)[^\\]|\\.)*?)\2)\]|(?=(?:\.|\[\])(?:\.|\[\]|$))/g
const ESCAPE_CHAR = /\\(\\)?/g

/** lodash's `toPath` for a string: `a.b[0]['c.d']` → `["a", "b", "0", "c.d"]`. */
export const toFieldPath = (field: string): string[] => {
  const path = field.startsWith(".") ? [""] : []
  for (const match of field.matchAll(PROP_NAME)) {
    const [text, number, quote, quoted] = match
    path.push(quote !== undefined && quoted !== undefined ? quoted.replace(ESCAPE_CHAR, "$1") : (number ?? text))
  }
  return path
}

const parsed = new Map<string, readonly string[]>()

/**
 * `toFieldPath` of a rule's `then.field`, parsed once per field (a ruleset has few): the same array for every call,
 * which callers only read. Bounded like the other per-string caches.
 */
export const fieldPathOf = (field: string): readonly string[] => {
  let path = parsed.get(field)
  if (path === undefined) {
    if (parsed.size > 4096) parsed.clear()
    parsed.set(field, (path = toFieldPath(field)))
  }
  return path
}

/** `JSONPath.toPathString` then `lodash.topath`, as nimma's fallback turns a jsonpath-plus path into Spectral's. */
export const plusPath = (path: readonly Segment[]): string[] => {
  let text = ""
  for (const segment of path) {
    const name = String(segment)
    if (/^(?:~|\^|@.*?\(\))$/u.test(name)) continue
    text += /^[0-9*]+$/u.test(name) ? `[${name}]` : `['${name}']`
  }
  return toFieldPath(text)
}
