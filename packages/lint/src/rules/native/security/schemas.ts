// The security pack's schema rules (OWASP API3:2023 and API4:2023): limits on arrays, strings and integers, string
// formats, integer formats and additional or unevaluated properties. Native behaviour: the Spectral OWASP ruleset's
// checks on every schema (and OpenAPI 2.0 parameter, items and header) whose `type` names the type, OpenAPI 3.1 type
// lists included; `direction: request` limits a rule to schemas of requests (parameters and request bodies), as
// vacuum checks array and string limits and additional properties.

import {
  getProp,
  isObject,
  toPointer,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
} from "../../../core/index.ts"
import { oneOf } from "../meta/support.ts"
import { quote, quoteList } from "../messages.ts"
import {
  BOOLEAN,
  documentOf,
  hasType,
  type PackOptions,
  packRule,
  port,
  STRINGS,
  strings,
  versionOf,
} from "./support.ts"

const TYPED = ["oas:Schema", "oas:Items", "oas:Parameter", "oas:Header"]

type Check = (node: NodeView, ctx: RuleContext) => void

/** The node is in the direction the options select. */
const inDirection = (node: NodeView, ctx: RuleContext): boolean =>
  ctx.options["direction"] !== "request" || node.scope === "request"

/** A rule over the typed nodes of one `type`, with the `direction` option. */
const typedRule = (id: string, type: string, check: Check): RuleDefinition =>
  port({
    id,
    kinds: TYPED,
    visit: (node, ctx) => {
      if (hasType(node.value, type) && inDirection(node, ctx)) check(node, ctx)
    },
  })

/** Reports a schema that has none of `names`: `<Type> schema has no "a", "b" or "c"`. */
const reportNone =
  (subject: string, names: readonly string[]): Check =>
  (node, ctx) => {
    if (names.every((name) => getProp(node.value, name) === undefined))
      ctx.report({ message: `${subject} schema has no ${quoteList(names)}` })
  }

const arrayLimitTree = typedRule("array-limit", "array", reportNone("Array", ["maxItems"]))

const stringLimitTree = typedRule("string-limit", "string", reportNone("String", ["maxLength", "enum", "const"]))

const stringRestrictedTree = typedRule(
  "string-restricted",
  "string",
  reportNone("String", ["format", "pattern", "enum", "const"]),
)

/** A bound of an integer schema: the keyword, or (OpenAPI 3.1+) the exclusive keyword as a number. */
const bounded = (node: NodeView, keyword: string, exclusive: string): boolean => {
  const { value } = node
  if (getProp(value, keyword) !== undefined) return true
  if (typeof getProp(value, exclusive) !== "number") return false
  const version = versionOf(node)
  return version !== "oas2" && version !== "oas3_0"
}

const integerLimitTree = typedRule("integer-limit", "integer", (node, ctx) => {
  const missing = [
    bounded(node, "minimum", "exclusiveMinimum") ? undefined : "minimum",
    bounded(node, "maximum", "exclusiveMaximum") ? undefined : "maximum",
  ].filter((name) => name !== undefined)
  if (missing.length === 0) return
  const message =
    missing.length === 2
      ? `Integer schema has neither "minimum" nor "maximum"`
      : `Integer schema has no ${quoteList(missing)}`
  ctx.report({ message })
})

const integerFormatTree = typedRule("integer-format", "integer", (node, ctx) => {
  const format = getProp(node.value, "format")
  const allowed = strings(ctx.options["formats"])
  if (format === undefined) ctx.report({ message: `Integer schema has no "format"` })
  else if (allowed.length > 0 && !allowed.some((name) => name === format))
    ctx.report({ message: `Integer schema format ${quote(format)} is not ${quoteList(allowed)}` })
})

const OBJECT_MEMBERS = ["properties", "additionalProperties", "unevaluatedProperties"]

/** An object schema: `type` names `object`, or it has no `type` and has object keywords (vacuum's `schemaIsObject`). */
const isObjectSchema = (value: unknown): boolean =>
  hasType(value, "object") ||
  (getProp(value, "type") === undefined && OBJECT_MEMBERS.some((name) => getProp(value, name) !== undefined))

const LATER: readonly unknown[] = ["oas3_1", "oas3_2"]
const COMPOSITION = new Set(["allOf", "anyOf", "oneOf", "if", "then", "else", "not", "dependentSchemas"])

/** What an object rule finds wrong in a schema, if anything. */
type ObjectCheck = (node: NodeView, ctx: RuleContext) => string | undefined

/** A rule on object schemas (OpenAPI 3.1+ only with `later`), reported at the schema as both vendors do. */
const objectRule = (id: string, check: ObjectCheck, later = false): RuleDefinition =>
  port({
    id,
    kinds: ["oas:Schema"],
    visit: (node, ctx) => {
      if (!isObjectSchema(node.value) || !inDirection(node, ctx) || (later && !LATER.includes(versionOf(node)))) return
      const message = check(node, ctx)
      if (message !== undefined) ctx.report({ message })
    },
  })

const POLY = ["allOf", "anyOf", "oneOf"]
const POLY_KEYS = new Set(POLY)

/** The `$ref` strings of a document, by whether they are written in `allOf`, `anyOf` or `oneOf` (one walk). */
const refsOf = (root: unknown, poly: Set<string>, plain: Set<string>): void => {
  const values: unknown[] = [root]
  const inPoly: boolean[] = [false]
  for (let top = values.length - 1; top >= 0; top = values.length - 1) {
    const value = values.pop()
    const composed = inPoly.pop() === true
    if (Array.isArray(value)) {
      for (const item of value) {
        values.push(item)
        inPoly.push(composed)
      }
      continue
    }
    if (!isObject(value)) continue
    const ref = value["$ref"]
    if (typeof ref === "string") (composed ? poly : plain).add(ref)
    for (const key of Object.keys(value)) {
      values.push(value[key])
      inPoly.push(POLY_KEYS.has(key))
    }
  }
}

/** The local `$ref` targets of a document referenced only from `allOf`, `anyOf` or `oneOf` (vacuum's "composed only"). */
const composedOnly = (root: unknown): ReadonlySet<string> => {
  const poly = new Set<string>()
  const plain = new Set<string>()
  refsOf(root, poly, plain)
  return new Set([...poly].filter((ref) => !plain.has(ref)))
}

const composedCache = new WeakMap<object, ReadonlySet<string>>()

/** Whether the schema at `path` is referenced only from compositions. */
const isComposedOnly = (node: NodeView, path: readonly (string | number)[]): boolean => {
  const root = documentOf(node)
  /* v8 ignore next -- the bundle of an OpenAPI document is an object */
  if (!isObject(root)) return false
  let refs = composedCache.get(root)
  if (refs === undefined) composedCache.set(root, (refs = composedOnly(root)))
  return refs.has(`#${toPointer(path)}`)
}

/**
 * A schema `requireFalse` exempts from stating `additionalProperties: false` (vacuum's exceptions): finite values
 * (`enum`, 3.1+ `const`), compositions and their parts, and 3.1+ `unevaluatedProperties: false`.
 */
const exempt = (node: NodeView): boolean => {
  const { value } = node
  // the checks that read neither the version nor the path first
  if (getProp(value, "enum") !== undefined || POLY.some((name) => getProp(value, name) !== undefined)) return true
  if (COMPOSITION.has(String(node.key))) return true
  if (LATER.includes(versionOf(node)) && (getProp(value, "const") !== undefined || closed(value))) return true
  const path = node.path
  return COMPOSITION.has(String(path.at(-2))) || isComposedOnly(node, path)
}

/** 3.1+ `unevaluatedProperties: false` closes the object. */
const closed = (value: unknown): boolean => getProp(value, "unevaluatedProperties") === false

const allowsMessage = (keyword: string): string =>
  `Object schema allows ${keyword === "additionalProperties" ? "additional" : "unevaluated"} properties`

/** `<keyword>` present and not false (with `requireFalse`, absent too): the object allows further properties. */
const allows =
  (keyword: string): ObjectCheck =>
  (node, ctx) => {
    const value = getProp(node.value, keyword)
    if (value === false) return undefined
    if (value === undefined && (ctx.options["requireFalse"] !== true || exempt(node))) return undefined
    return value === undefined ? `Object schema has no ${JSON.stringify(keyword)} set to false` : allowsMessage(keyword)
  }

/** `<keyword>` true or a schema without `maxProperties`: the number of further properties is unbounded. */
const unbounded =
  (keyword: string): ObjectCheck =>
  (node) => {
    const value = getProp(node.value, keyword)
    return (value !== true && !isObject(value)) || getProp(node.value, "maxProperties") !== undefined
      ? undefined
      : `Object schema with ${JSON.stringify(keyword)} has no "maxProperties"`
  }

const noAdditionalPropertiesTree = objectRule("no-additionalProperties", allows("additionalProperties"))

const constrainedAdditionalPropertiesTree = objectRule(
  "constrained-additionalProperties",
  unbounded("additionalProperties"),
)

const noUnevaluatedPropertiesTree = objectRule("no-unevaluatedProperties", allows("unevaluatedProperties"), true)

const constrainedUnevaluatedPropertiesTree = objectRule(
  "constrained-unevaluatedProperties",
  unbounded("unevaluatedProperties"),
  true,
)

// ---------------------------------------------------------------------------------------------------------------
// The rules: each tree rule with its options
// ---------------------------------------------------------------------------------------------------------------

const DIRECTION = { direction: oneOf("all", "request") }

/** A rule over the typed nodes of one `type`, with the `direction` option. */
const typed = (tree: RuleDefinition, options: PackOptions = {}) =>
  packRule(tree, {
    ...options,
    defaults: { direction: "all", ...options.defaults },
    checks: { ...DIRECTION, ...options.checks },
  })

export const arrayLimit = typed(arrayLimitTree, { pins: { vacuum: { direction: "request" } } })

export const stringLimit = typed(stringLimitTree, { pins: { vacuum: { direction: "request" } } })

export const stringRestricted = typed(stringRestrictedTree)

export const integerLimit = typed(integerLimitTree)

export const integerFormat = typed(integerFormatTree, {
  defaults: { formats: [] },
  checks: { formats: STRINGS },
  pins: { vacuum: { formats: ["int32", "int64"] } },
})

/** A rule on object schemas, with the `direction` option (vacuum: requests only). */
const objectSchemas = (tree: RuleDefinition, options: PackOptions = {}) =>
  packRule(tree, {
    ...options,
    defaults: { direction: "all", ...options.defaults },
    checks: { ...DIRECTION, ...options.checks },
    pins: { vacuum: { direction: "request", ...options.pins?.["vacuum"] } },
  })

export const noAdditionalProperties = objectSchemas(noAdditionalPropertiesTree, {
  defaults: { requireFalse: false },
  checks: { requireFalse: BOOLEAN },
  pins: { vacuum: { requireFalse: true } },
})

export const constrainedAdditionalProperties = objectSchemas(constrainedAdditionalPropertiesTree)

export const noUnevaluatedProperties = objectSchemas(noUnevaluatedPropertiesTree)

export const constrainedUnevaluatedProperties = objectSchemas(constrainedUnevaluatedPropertiesTree)
