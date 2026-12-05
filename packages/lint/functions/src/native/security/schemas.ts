// The security pack's schema rules (OWASP API3:2023 and API4:2023): limits on arrays, strings and integers, string
// formats, integer formats and additional or unevaluated properties. Native behaviour: the Spectral OWASP ruleset's
// checks on every schema (and OpenAPI 2.0 parameter, items and header) whose `type` names the type, OpenAPI 3.1 type
// lists included; `direction: request` limits a rule to schemas of requests (parameters and request bodies), as
// vacuum checks array and string limits and additional properties.

import { getProp, isObject } from "@aspec/lint-core"
import { quote, quoteList } from "../messages.ts"
import { oneOf } from "../meta/support.ts"
import {
  BOOLEAN,
  hasType,
  packRule,
  rootOf,
  STRINGS,
  strings,
  versionOf,
  type CheckInput,
  type PackRule,
} from "./support.ts"

const TYPED = ["oas:Schema", "oas:Items", "oas:Parameter", "oas:Header"]

const DIRECTION = { direction: oneOf("all", "request") }

/** The node is in the direction the options select. */
const inDirection = (input: CheckInput): boolean =>
  input.options["direction"] !== "request" || input.node.scope === "request"

/** A rule over the typed nodes of one `type`, with the `direction` option. */
const typedRule = (
  parts: Omit<PackRule, "on" | "check"> & { readonly type: string; readonly check: (input: CheckInput) => void },
) =>
  packRule({
    ...parts,
    on: TYPED,
    defaults: { direction: "all", ...parts.defaults },
    checks: { ...DIRECTION, ...parts.checks },
    check: (input) => {
      if (hasType(input.node.value, parts.type) && inDirection(input)) parts.check(input)
    },
  })

/** The members of `names` the node has none of. */
const hasNone = (input: CheckInput, names: readonly string[]): boolean =>
  names.every((name) => getProp(input.node.value, name) === undefined)

/** Reports a schema that has none of `names`: `<Type> schema has no "a", "b" or "c"`. */
const reportNone = (input: CheckInput, subject: string, names: readonly string[]): void => {
  if (hasNone(input, names)) input.context.report({ message: `${subject} schema has no ${quoteList(names)}` })
}

export const arrayLimit = typedRule({
  id: "array-limit",
  type: "array",
  pins: { vacuum: { direction: "request" } },
  check: (input) => reportNone(input, "Array", ["maxItems"]),
})

export const stringLimit = typedRule({
  id: "string-limit",
  type: "string",
  pins: { vacuum: { direction: "request" } },
  check: (input) => reportNone(input, "String", ["maxLength", "enum", "const"]),
})

export const stringRestricted = typedRule({
  id: "string-restricted",
  type: "string",
  check: (input) => reportNone(input, "String", ["format", "pattern", "enum", "const"]),
})

/** A bound of an integer schema: the keyword, or (OpenAPI 3.1+) the exclusive keyword as a number. */
const bounded = (input: CheckInput, keyword: string, exclusive: string): boolean => {
  const { value } = input.node
  if (getProp(value, keyword) !== undefined) return true
  const version = versionOf(input.node)
  return version !== "oas2" && version !== "oas3_0" && typeof getProp(value, exclusive) === "number"
}

export const integerLimit = typedRule({
  id: "integer-limit",
  type: "integer",
  check: (input) => {
    const missing = [
      bounded(input, "minimum", "exclusiveMinimum") ? undefined : "minimum",
      bounded(input, "maximum", "exclusiveMaximum") ? undefined : "maximum",
    ].filter((name) => name !== undefined)
    if (missing.length === 0) return
    const message =
      missing.length === 2
        ? `Integer schema has neither "minimum" nor "maximum"`
        : `Integer schema has no ${quoteList(missing)}`
    input.context.report({ message })
  },
})

export const integerFormat = typedRule({
  id: "integer-format",
  type: "integer",
  defaults: { formats: [] },
  checks: { formats: STRINGS },
  pins: { vacuum: { formats: ["int32", "int64"] } },
  check: (input) => {
    const format = getProp(input.node.value, "format")
    const allowed = strings(input.options["formats"])
    if (format === undefined) input.context.report({ message: `Integer schema has no "format"` })
    else if (allowed.length > 0 && !allowed.some((name) => name === format))
      input.context.report({ message: `Integer schema format ${quote(format)} is not ${quoteList(allowed)}` })
  },
})

const OBJECT_MEMBERS = ["properties", "additionalProperties", "unevaluatedProperties"]

/** An object schema: `type` names `object`, or it has no `type` and has object keywords (vacuum's `schemaIsObject`). */
const isObjectSchema = (value: unknown): boolean =>
  hasType(value, "object") ||
  (getProp(value, "type") === undefined && OBJECT_MEMBERS.some((name) => getProp(value, name) !== undefined))

const LATER = ["oas3_1", "oas3_2"]
const COMPOSITION = new Set(["allOf", "anyOf", "oneOf", "if", "then", "else", "not", "dependentSchemas"])

/** What an object rule finds wrong in a schema, if anything. */
type ObjectCheck = (input: CheckInput) => string | undefined

/** A rule on object schemas (OpenAPI 3.1+ only with `later`), reported at the schema as both vendors do. */
const objectRule = (id: string, check: ObjectCheck, extra: Partial<PackRule> = {}, later = false) =>
  packRule({
    id,
    on: ["oas:Schema"],
    ...extra,
    defaults: { direction: "all", ...extra.defaults },
    checks: { ...DIRECTION, ...extra.checks },
    pins: { vacuum: { direction: "request", ...extra.pins?.["vacuum"] } },
    check: (input) => {
      const version = versionOf(input.node)
      if (!isObjectSchema(input.node.value) || !inDirection(input) || (later && !LATER.includes(String(version))))
        return
      const message = check(input)
      if (message !== undefined) input.context.report({ message })
    },
  })

/** The schema closes its object through `<keyword>: false`. */
const closedBy = (input: CheckInput, keyword: string): boolean => getProp(input.node.value, keyword) === false

const POLY = new Set(["allOf", "anyOf", "oneOf"])

/** The local `$ref` targets of a document referenced only from `allOf`, `anyOf` or `oneOf` (vacuum's "composed only"). */
const composedOnly = (root: unknown): ReadonlySet<string> => {
  const poly = new Set<string>()
  const plain = new Set<string>()
  const walk = (value: unknown, inPoly: boolean): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item, inPoly)
      return
    }
    if (!isObject(value)) return
    const ref = getProp(value, "$ref")
    if (typeof ref === "string") (inPoly ? poly : plain).add(ref)
    for (const [key, item] of Object.entries(value)) walk(item, POLY.has(key))
  }
  walk(root, false)
  return new Set([...poly].filter((ref) => !plain.has(ref)))
}

const composedCache = new WeakMap<object, ReadonlySet<string>>()

/** Whether the node's schema is referenced only from compositions. */
const isComposedOnly = (input: CheckInput): boolean => {
  const root = rootOf(input.context)
  /* v8 ignore next -- the bundle of an OpenAPI document is an object */
  if (!isObject(root)) return false
  let refs = composedCache.get(root)
  if (refs === undefined) composedCache.set(root, (refs = composedOnly(root)))
  return refs.has(`#${input.node.pointer()}`)
}

/**
 * A schema `requireFalse` exempts from stating `additionalProperties: false` (vacuum's exceptions): finite values
 * (`enum`, 3.1+ `const`), compositions and their parts, and 3.1+ `unevaluatedProperties: false`.
 */
const exempt = (input: CheckInput): boolean => {
  const { value } = input.node
  const later = LATER.includes(String(versionOf(input.node)))
  if (getProp(value, "enum") !== undefined || (later && getProp(value, "const") !== undefined)) return true
  if ([...POLY].some((name) => getProp(value, name) !== undefined) || isComposedOnly(input)) return true
  const parentKey = input.node.path.at(-2)
  return (
    COMPOSITION.has(String(input.node.key)) ||
    COMPOSITION.has(String(parentKey)) ||
    (later && closedBy(input, "unevaluatedProperties"))
  )
}

const allowsMessage = (keyword: string): string =>
  `Object schema allows ${keyword === "additionalProperties" ? "additional" : "unevaluated"} properties`

/** `<keyword>` present and not false (with `requireFalse`, absent too): the object allows further properties. */
const allows =
  (keyword: string): ObjectCheck =>
  (input) => {
    const value = getProp(input.node.value, keyword)
    if (value === false) return undefined
    if (value === undefined && (input.options["requireFalse"] !== true || exempt(input))) return undefined
    return value === undefined ? `Object schema has no ${JSON.stringify(keyword)} set to false` : allowsMessage(keyword)
  }

/** `<keyword>` true or a schema without `maxProperties`: the number of further properties is unbounded. */
const unbounded =
  (keyword: string): ObjectCheck =>
  (input) => {
    const value = getProp(input.node.value, keyword)
    return (value !== true && !isObject(value)) || getProp(input.node.value, "maxProperties") !== undefined
      ? undefined
      : `Object schema with ${JSON.stringify(keyword)} has no "maxProperties"`
  }

export const noAdditionalProperties = objectRule("no-additionalProperties", allows("additionalProperties"), {
  defaults: { requireFalse: false },
  checks: { requireFalse: BOOLEAN },
  pins: { vacuum: { requireFalse: true } },
})

export const constrainedAdditionalProperties = objectRule(
  "constrained-additionalProperties",
  unbounded("additionalProperties"),
)

export const noUnevaluatedProperties = objectRule("no-unevaluatedProperties", allows("unevaluatedProperties"), {}, true)

export const constrainedUnevaluatedProperties = objectRule(
  "constrained-unevaluatedProperties",
  unbounded("unevaluatedProperties"),
  {},
  true,
)
