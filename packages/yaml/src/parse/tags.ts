// Tags in the data parse (YAML 1.2, 3.3 and 10): a scalar's value by its tag, and whether a collection's tag fits its
// kind. The non-specific tag `!` and `!!str` give the text; the JSON and core schemas know `!!null`, `!!bool`,
// `!!int` and `!!float`, whose content must resolve to their type; `!!map` and `!!seq` only tag their kinds. A tag the
// schema does not know cannot be constructed: the node's content is kept as it is (a scalar's text, unresolved), which
// `parseDocument` reports as `unknown-tag`.

import type { EventState } from "../scanner/events/state.ts"
import { PLAIN } from "../scanner/tokens/queue.ts"
import { FAILSAFE, type Resolve, type Scalar } from "./schema.ts"

export const YAML_TAG = "tag:yaml.org,2002:"
export const STR_TAG = `${YAML_TAG}str`
export const MAP_TAG = `${YAML_TAG}map`
export const SEQ_TAG = `${YAML_TAG}seq`

/** The scalar tags of the JSON and core schemas: what their content must resolve to (`typeof`, `integer`). */
const TYPED: Readonly<Record<string, string>> = {
  [`${YAML_TAG}null`]: "object",
  [`${YAML_TAG}bool`]: "boolean",
  [`${YAML_TAG}int`]: "integer",
  [`${YAML_TAG}float`]: "number",
}

/** Whether a resolved value is of the type a tag expects (an integer is a float too). */
const fits = (value: Scalar, expected: string): boolean => {
  const kind = Number.isInteger(value) ? "integer" : typeof value
  return kind === expected || (expected === "number" && kind === "integer")
}

/** Whether `schema` knows `tag` (`!`, `!!str`, `!!map`, `!!seq`; and the typed scalars but in the failsafe schema). */
export const isKnownTag = (tag: string, schema: number): boolean =>
  tag === "!" || tag === STR_TAG || tag === MAP_TAG || tag === SEQ_TAG || (schema !== FAILSAFE && tag in TYPED)

/** A plain scalar's value; the JSON schema fails on a scalar it does not resolve. */
export const plainValue = (p: EventState, resolve: Resolve, text: string): Scalar => {
  const value = resolve(text)
  return value !== undefined ? value : unresolved(p, text)
}

/** A plain scalar the JSON schema does not resolve. */
const unresolved = (p: EventState, text: string): never =>
  p.s.fail(
    "unresolved-scalar",
    `the JSON schema resolves '${text}' to no type (null, a boolean or a number)`,
    p.start,
    p.end,
  )

/** The value of a scalar with tag `tag`. */
const tagged = (p: EventState, tag: string, resolve: Resolve, schema: number): Scalar => {
  const text = p.value()
  if (tag === "!" || tag === STR_TAG) return text
  if (tag === MAP_TAG || tag === SEQ_TAG) return kindMismatch(p, tag)
  const expected = schema === FAILSAFE ? undefined : TYPED[tag]
  if (expected === undefined) return text
  const value = resolve(text)
  if (value !== undefined && fits(value, expected)) return value
  return p.s.fail("invalid-tagged-value", `'${text}' is not a valid ${tag.slice(YAML_TAG.length)}`, p.start, p.end)
}

/** A known tag on a node of another kind. */
export const kindMismatch = (p: EventState, tag: string): never =>
  p.s.fail("invalid-tagged-value", `a ${tag.replace(YAML_TAG, "!!")} tag on a node of another kind`, p.start, p.end)

/** The value of the scalar event in `p`. */
export const scalarValue = (p: EventState, resolve: Resolve, schema: number): Scalar => {
  const tag = p.tag
  if (tag !== undefined) return tagged(p, tag, resolve, schema)
  if (p.style !== PLAIN) return p.value()
  const text = p.value()
  const value = resolve(text)
  return value !== undefined ? value : unresolved(p, text)
}

/** Checks the tag of a collection start event: `!`, its kind's tag, or a tag the schema does not know. */
export const collectionTag = (p: EventState, map: boolean, schema: number): void => {
  const tag = p.tag
  if (tag === undefined || tag === "!" || tag === (map ? MAP_TAG : SEQ_TAG) || !isKnownTag(tag, schema)) return
  kindMismatch(p, tag)
}
