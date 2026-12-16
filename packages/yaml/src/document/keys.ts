// Mapping keys of `parseDocument`: the key's string (a scalar key's text when the JSON model finds it is not a
// string, as aspec's CLI keys it), the key's span, merge keys, and repeated keys by the duplicate policy, with the
// spans of the earlier definitions.

/* oxlint-disable typescript/no-unsafe-type-assertion -- a mapping frame's data is a mapping */
import { DUPLICATE_ERROR, DUPLICATE_LAST } from "../parse/members.ts"
import type { KeyEquality } from "../parse/equal.ts"
import { keyOf, plainKey, type Scalar } from "../parse/schema.ts"
import { LITERAL, PLAIN } from "../scanner/tokens/queue.ts"
import { isEmpty, type ComposerBase } from "./composer-base.ts"
import { blockScalarEnd, flowEmptyKey, skipBlanks, skipToContent } from "./node-ends.ts"
import type { Frame } from "./frame.ts"
import { MESSAGES } from "./issues.ts"
import { strictValue } from "./json-model.ts"
import { looseValue } from "./values.ts"

/** Where the event's node starts: after its properties (and the blanks, line breaks and comments after them). */
export const contentStart = (c: ComposerBase): number => {
  const p = c.p
  const props = Math.max(p.anchorEnd, p.tagEnd)
  return props === -1 ? p.start : skipToContent(c.text, props)
}

/** A first key with properties starts its mapping there (the range of a mapping starts at its first key). */
const firstKey = (c: ComposerBase, f: Frame, start: number): void => {
  if (f.entries === 0 && (f.pair || c.p.start === f.start)) f.start = start
}

/** Where an empty key without properties is: in a flow collection right after the `,`, `[` or `{` before it. */
const emptyKey = (c: ComposerBase, f: Frame): number => {
  const p = c.p
  return f.block ? skipBlanks(c.text, p.start) : flowEmptyKey(c.text, p.start)
}

/** Sets the span of the scalar key in `p` on the frame: from its content, an empty key where it starts. */
const keySpan = (c: ComposerBase, f: Frame): void => {
  const p = c.p
  const props = Math.max(p.anchorEnd, p.tagEnd)
  if (isEmpty(p)) {
    f.keyStart = f.keyEnd = props !== -1 ? skipBlanks(c.text, props) : emptyKey(c, f)
  } else {
    f.keyStart = contentStart(c)
    f.keyEnd = p.style >= LITERAL ? blockScalarEnd(c.text, f.keyStart, p.end, p.valueText === "") : p.end
  }
  if (props !== -1 || f.pair) firstKey(c, f, f.keyStart)
}

/** A scalar key. */
export const keyScalar = (c: ComposerBase, f: Frame): void => {
  keySpan(c, f)
  if (f.quiet) return member(c, f, "")
  if (c.settings.strict) return member(c, f, strictKey(c, f.keyStart, f.keyEnd))
  if (c.maps) return mapMember(c, f, mapKey(c, f, f.keyStart, f.keyEnd))
  member(c, f, looseKey(c, f, f.keyStart, f.keyEnd))
}

/** A member of a `Map` mapping with the key `key` (any value; `maps`): its text for paths, its id for equality. */
export const mapMember = (c: ComposerBase, f: Frame, key: unknown): void => {
  f.mapKey = key
  f.label = typeof key === "object" && key !== null ? undefined : keyOf(key as Scalar)
  member(c, f, f.label ?? "", (c.equality as KeyEquality).id(key))
}

/** A scalar key with `maps`: its value; `<<` a merge key when merging. */
const mapKey = (c: ComposerBase, f: Frame, start: number, end: number): unknown => {
  const p = c.p
  if (p.tag === undefined && p.anchorStart === -1 && p.style === PLAIN && c.merges && p.value() === "<<") {
    f.merging = true
    return "<<"
  }
  const value = looseValue(c, start, end)
  if (p.anchorStart !== -1) c.anchor(value, -1)
  return value
}

/** A key in the JSON model: its value when that is a string, else its text (a `non-string-key` warning). */
const strictKey = (c: ComposerBase, start: number, end: number): string => {
  c.props(-1, start, end)
  const p = c.p
  const value = strictValue(p, c.resolve)
  if (typeof value === "string") return value
  c.issueAt("non-string-key", true, start, end)
  return p.value()
}

/** A key read as data: a plain key typed by the schema and turned into a string; `<<` a merge key when merging. */
const looseKey = (c: ComposerBase, f: Frame, start: number, end: number): string => {
  const p = c.p
  if (p.tag === undefined && p.anchorStart === -1) {
    const text = p.value()
    if (p.style !== PLAIN) return text
    if (c.merges && text === "<<") f.merging = true
    return plainKey(text, c.schema) ?? keyOf(c.resolve(text) ?? looseValue(c, start, end))
  }
  const value = looseValue(c, start, end)
  if (p.anchorStart !== -1) c.anchor(value, -1)
  return keyOf(value)
}

/** An alias as a key: in the JSON model an `alias` warning (the member is dropped); else its scalar value's text. */
export const aliasKey = (c: ComposerBase, f: Frame): void => {
  const p = c.p
  if (f.quiet) return skipped(f, p.start, p.end)
  if (c.settings.strict) return dropped(c, f, "alias", true)
  const name = p.anchor() as string
  const anchors = c.anchors
  if (anchors === undefined || !anchors.has(name)) return dropped(c, f, "undefined-alias", false)
  const value = anchors.get(name)
  if (!c.maps && typeof value === "object" && value !== null) return dropped(c, f, "complex-key", false)
  f.keyStart = p.start
  f.keyEnd = p.end
  if (c.maps) mapMember(c, f, value)
  else member(c, f, keyOf(value as Scalar))
}

/** A key the member of which is dropped, with an issue on the key. */
const dropped = (c: ComposerBase, f: Frame, code: string, warning: boolean): void => {
  const p = c.p
  c.issueAt(code, warning, p.start, p.end)
  skipped(f, p.start, p.end)
}

/** A collection as a key: a `complex-key` issue on its span (set when it closes); the member is dropped. */
export const complexKey = (c: ComposerBase, f: Frame, child: Frame): void => {
  firstKey(c, f, child.start)
  child.quiet = true
  child.role = 1
  if (!f.quiet) child.issue = c.issueAt("complex-key", c.settings.strict, 0, 0)
}

/** A collection key with `maps` (composed whole: `key`; its span set on the frame). */
export const mapCollectionKey = (c: ComposerBase, f: Frame, key: unknown): void => {
  firstKey(c, f, f.keyStart)
  mapMember(c, f, key)
}

/** A key whose member the data does not keep: its value is read and dropped. */
export const skipped = (f: Frame, start: number, end: number): void => {
  f.entries++
  f.keyed = true
  f.skip = true
  f.keyTail = -1
  f.keyStart = start
  f.keyEnd = end
}

/**
 * A member's key (its span set on the frame) was read: its value comes next, unless the key repeats and the policy
 * keeps the other one.
 */
const member = (c: ComposerBase, f: Frame, key: string, id = key): void => {
  f.entries++
  f.keyed = true
  f.keyTail = -1
  f.key = key
  f.id = id
  f.skip = f.quiet
  f.drop = false
  if (f.quiet) return
  const seen = f.seen
  const repeated = (c.maps ? mapHas(f, id) : Object.hasOwn(f.data, key)) && f.merged?.delete(id) !== true
  if (!repeated) {
    if (seen !== undefined) spans(seen, id).push(f.keyStart, f.keyEnd)
    return
  }
  duplicate(c, f, id)
}

/**
 * Whether a `Map` mapping has a key equal to the pending one (by its id); a new key is recorded, a repeated one is
 * the key already stored (a later value replaces that member).
 */
const mapHas = (f: Frame, id: string): boolean => {
  const ids = (f.ids ??= new Map())
  if (!ids.has(id)) {
    ids.set(id, f.mapKey)
    return false
  }
  f.mapKey = ids.get(id)
  return true
}

const spans = (seen: Map<string, number[]>, key: string): number[] => {
  let list = seen.get(key)
  if (list === undefined) seen.set(key, (list = []))
  return list
}

/** The key spans of the members kept so far, by key (built on the first repeated key of a mapping). */
const seenOf = (c: ComposerBase, f: Frame): Map<string, number[]> => {
  const table = c.table
  const seen = new Map<string, number[]>()
  const keys = c.maps ? table.ids : table.keys
  for (let row = table.first[f.row] as number; row !== -1; row = table.next[row] as number) {
    spans(seen, keys[row] as string).push(table.keyStart[row] as number, table.keyEnd[row] as number)
  }
  return (f.seen = seen)
}

/** A repeated key: `duplicate-key` with the earlier definitions; the first value is kept unless the policy is 'last'. */
const duplicate = (c: ComposerBase, f: Frame, key: string): void => {
  const list = spans(f.seen ?? seenOf(c, f), key)
  const related = list.slice()
  list.push(f.keyStart, f.keyEnd)
  const policy = c.settings.duplicates
  c.issues.push({
    code: "duplicate-key",
    message: MESSAGES["duplicate-key"] as string,
    warning: policy !== DUPLICATE_ERROR,
    row: -1,
    start: f.keyStart,
    end: f.keyEnd,
    related,
  })
  if (policy !== DUPLICATE_LAST) {
    // as `parse` does, the repeated member is read for its anchors and aliases; the JSON model has neither
    if (c.settings.strict) f.skip = true
    else f.drop = true
    return
  }
  const table = c.table
  const keys = c.maps ? table.ids : table.keys
  for (let row = table.first[f.row] as number; row !== -1; row = table.next[row] as number) {
    if (keys[row] === key) table.keys[row] = table.ids[row] = undefined
  }
}
