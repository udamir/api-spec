// A scalar's value from its event: explicit core tags (`!!str`, `!!null`, `!!bool`, `!!int`, `!!float`, the
// non-specific `!`) choose the type; any other tag is read as if the node had none.

import type { EventState } from "../scanner/event-state.ts"
import { PLAIN } from "../scanner/tokens.ts"
import type { Resolve, Scalar } from "./schema.ts"

const CORE = "tag:yaml.org,2002:"

/** What a tagged scalar must resolve to: `typeof` of the value (`object` for null), or `integer`. */
const EXPECTED: Readonly<Record<string, string>> = {
  [`${CORE}null`]: "object",
  [`${CORE}bool`]: "boolean",
  [`${CORE}int`]: "integer",
  [`${CORE}float`]: "number",
}

const kindOf = (value: unknown): string => (Number.isInteger(value) ? "integer" : typeof value)

/** The value of a scalar with tag `tag`. */
const tagged = (p: EventState, tag: string, resolve: Resolve): Scalar => {
  const text = p.value()
  if (tag === "!" || tag === `${CORE}str`) return text
  const expected = EXPECTED[tag]
  if (expected === undefined) return p.style === PLAIN ? resolve(text) : text
  const value = resolve(text)
  const kind = kindOf(value)
  if (kind === expected || (expected === "number" && kind === "integer")) return value
  return p.s.fail("invalid-tagged-value", `'${text}' is not a valid ${tag.slice(CORE.length)}`, p.start, p.end)
}

/** The value of the scalar event in `p`. */
export const scalarValue = (p: EventState, resolve: Resolve): Scalar => {
  const tag = p.tag
  if (tag !== undefined) return tagged(p, tag, resolve)
  return p.style === PLAIN ? resolve(p.value()) : p.value()
}
