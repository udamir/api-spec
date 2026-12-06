// The JSON model (`jsonModel: true`, the strict mode of aspec's CLI): scalars are read as yaml 2 reads the YAML 1.2
// core schema, so a tagged scalar whose text does not fit its core tag is the string (`!!int abc`, `!!float 1`), a
// tag outside the schema reads as a string, and the binary, timestamp and merge tags, whose values are not JSON, read
// as null. What the JSON data model cannot hold is a warning, with the codes below.

import type { EventState } from "../scanner/event-state.ts"
import { PLAIN } from "../scanner/tokens.ts"
import { resolveCore, type Resolve } from "../parse/schema.ts"

const CORE = "tag:yaml.org,2002:"

/** The tags of the core schema: other tags are warnings in the JSON model. */
export const CORE_TAGS: ReadonlySet<string> = new Set(
  ["str", "int", "float", "bool", "null", "map", "seq"].map((name) => `${CORE}${name}`),
)

const INT = /^(?:[-+]?[0-9]+|0o[0-7]+|0x[0-9a-fA-F]+)$/
const FLOAT =
  /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN|[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+|[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*))$/
const BOOL = /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/
const NULL = /^(?:~|[Nn]ull|NULL)?$/

/** Tags whose values are objects outside JSON (yaml's known tags): null in the JSON model. */
const OBJECT_TAGS: ReadonlySet<string> = new Set(["binary", "timestamp", "merge"].map((name) => `${CORE}${name}`))

const typed = (tag: string, text: string): unknown => {
  switch (tag) {
    case `${CORE}int`:
      return INT.test(text) ? negativeZero(text, resolveCore(text)) : text
    case `${CORE}float`:
      return FLOAT.test(text) ? negativeZero(text, resolveCore(text)) : text
    case `${CORE}bool`:
      return BOOL.test(text) ? resolveCore(text) : text
    case `${CORE}null`:
      return NULL.test(text) ? null : text
    default:
      return OBJECT_TAGS.has(tag) ? null : text
  }
}

/** The value of the scalar event in `p` in the JSON model (yaml 2 reads the integer `-0` as negative zero). */
export const strictValue = (p: EventState, resolve: Resolve): unknown => {
  const tag = p.tag
  if (tag !== undefined) return typed(tag, p.value())
  if (p.style !== PLAIN) return p.value()
  const text = p.value()
  return negativeZero(text, resolve(text))
}

/** yaml 2 reads a zero written with `-` as negative zero, the integer `-0` too. */
const negativeZero = (text: string, value: unknown): unknown =>
  value === 0 && text.charCodeAt(0) === 0x2d ? -0 : value

const DECIMAL = /^[-+]?[0-9]+$/

/**
 * Whether a number read from `text` is an integer literal that lost precision: neither exactly the written integer
 * nor written back as it (`9007199254740993` is; `33251957256157350` is not: it is the shortest form of its number).
 */
export const inexactInteger = (text: string, value: number): boolean => {
  if (Number.isSafeInteger(value) || !DECIMAL.test(text) || !Number.isInteger(value)) return false
  const written = text.replace(/^\+/, "").replace(/^(-?)0+(?=\d)/, "$1")
  return written !== String(value) && BigInt(text) !== BigInt(value)
}
