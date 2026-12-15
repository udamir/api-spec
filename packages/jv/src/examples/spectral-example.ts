// Reproduces the results of Spectral 6.17.1's `oasExample` function (spectral-rulesets 1.23.1); written from its
// observed output and the tests. The values a media type, parameter, header or schema holds (spectral-items.ts) are
// validated against the schema: in place on the raw document when the schema is a node of it (a DocumentValidator per
// document and plan), otherwise as Spectral does it, on a prepared JSON copy through `oasSchema`. Spectral compiles a
// fresh copy per call, so only a call's first compiled value is checked against the meta-schema.

import { fromPointer, isObject, isObjectLike, type JsonPath } from "../base.ts"
import { DocumentValidator } from "../document.ts"
import type { SNode } from "../node.ts"
import { schemaResults } from "../spectral-results.ts"
import type { CheckResult, DialectName, SchemaResult, Scope } from "../types.ts"
import { getPath, isRef, read } from "./json.ts"
import { rawPointer } from "./locate.ts"
import { mediaItems, schemaItems, scopeOf, type ExampleOptions, type ValidationItem } from "./spectral-items.ts"
import { jsonCopy, oasSchemaResults, type SpectralHost, type SpectralPlan } from "./spectral-schema.ts"
import { cleanSchema, relaxRequired } from "./spectral-traverse.ts"

const MUST_EXIST = '#{{print("property")}}must exist'

/** The raw document and how its schemas validate. */
export interface Setup {
  readonly raw: object
  readonly plan: SpectralPlan
  readonly dialect: Exclude<DialectName, "auto">
}

const validators = new WeakMap<object, Map<string, DocumentValidator>>()

/** The document's validator for the plan, shared by every caller; `metaValidation`: Ajv's first-compile check. */
export const documentValidator = ({ raw, plan, dialect }: Setup, metaValidation: boolean): DocumentValidator => {
  const key = `${dialect}:${plan.oas2}:${plan.nullable}:${metaValidation}`
  let byKey = validators.get(raw)
  if (byKey === undefined) {
    byKey = new Map()
    validators.set(raw, byKey)
  }
  let validator = byKey.get(key)
  if (validator === undefined) {
    validator = new DocumentValidator(raw, {
      dialect,
      oas2: plan.oas2,
      nullableMessage: plan.nullable,
      metaValidation: metaValidation ? "every" : "off",
    })
    byKey.set(key, validator)
  }
  return validator
}

/** A schema node of the raw document, on the validator that checks it. */
export interface Target {
  readonly validator: DocumentValidator
  readonly node: SNode
  readonly pointer: string
}

/** The values of one call and the API side they are validated for. */
export interface ItemsAt {
  readonly items: readonly ValidationItem[]
  readonly scope: Scope
}

/** A compile issue: the schema (or its meta-schema check) failed, not the value. */
const isIssue = (outcome: CheckResult): boolean => outcome !== null && outcome !== "skip" && !Array.isArray(outcome)

/** The same schema node on the validator without the meta-schema check (Ajv's later compiles of the same copy). */
const laterTarget = (setup: Setup, first: Target): Target => {
  const validator = documentValidator(setup, false)
  const node = validator.nodeAt(first.pointer)
  /* v8 ignore next -- the pointer named a node of the same document on the first validator */
  return node === undefined ? first : { validator, node, pointer: first.pointer }
}

const resultsOf = (outcome: CheckResult, item: ValidationItem): SchemaResult[] => {
  if (outcome === null || outcome === "skip") return []
  if (!Array.isArray(outcome)) return [{ message: outcome.message, path: [...item.path] }]
  return schemaResults(outcome, item.path, item.value)
}

/**
 * The results of one call's values on a node of the raw document. Every value compiles a fresh copy in OpenAPI 2.0
 * (oasSchema's `x-nullable` copy), so each is checked with the meta-schema; otherwise the call's copy is compiled once:
 * the first value that is defined is checked with the meta-schema (`first`), and when the schema fails to compile
 * there, the later values compile it again without that check.
 */
export const validateItems = (site: ItemsAt, setup: Setup, first: Target): SchemaResult[] => {
  const results: SchemaResult[] = []
  let target = first
  let compiled = false
  for (const item of site.items) {
    if (item.value === undefined) {
      results.push({ message: MUST_EXIST, path: [...item.path] })
      continue
    }
    const outcome = target.validator.check(target.node, item.value, { scope: site.scope })
    if (!compiled && !setup.plan.oas2 && isIssue(outcome)) target = laterTarget(setup, first)
    compiled = true
    results.push(...resultsOf(outcome, item))
  }
  return results
}

/** One `oasExample` call, as the host provides it. */
export interface OasExampleCall {
  /** The function's input (`targetVal`): a media type, parameter, header or schema. */
  readonly target: object
  /** The function's options. */
  readonly options: ExampleOptions
  /** `context.path` (a path of Spectral's resolved tree). */
  readonly path: JsonPath
  /** How the document's formats validate. */
  readonly plan: SpectralPlan
  /** The raw document (`documentInventory.unresolved`). */
  readonly raw: unknown
  /** Spectral's resolved tree (`documentInventory.resolved`). */
  readonly resolved: unknown
  /** The document is OpenAPI 2.0 (`document.formats` has `oas2`). */
  readonly oas2: boolean
  /** Spectral's `rule.resolved` (the host's `resolved`). */
  readonly resolvedRule: boolean
  /** The rule host: its document's Ajv instances. */
  readonly host: SpectralHost
}

/** The schema member of the target (`$`: the target itself), read as JavaScript reads it. */
const schemaOf = ({ target, options }: OasExampleCall): unknown =>
  options.schemaField === "$" ? target : read(target, String(options.schemaField))

/**
 * OpenAPI 2.0: a boolean `required` of the schema itself is dropped. Spectral tests the member with `in`, which throws
 * a TypeError for a schema that is not an object.
 */
const without2Required = (schema: unknown): unknown => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `in` throws Spectral's TypeError for primitives
  if (!("required" in (schema as object)) || !isObject(schema) || typeof schema["required"] !== "boolean") return schema
  const { required: _required, ...rest } = schema
  return rest
}

/**
 * The schema's node in the raw document, when the target is the resolved tree's node at its path and its schema is
 * not a reference the resolver left in place (a cycle it cut, or one it could not follow).
 */
const inPlace = (
  call: OasExampleCall,
  schema: unknown,
): { readonly setup: Setup; readonly first: Target } | undefined => {
  const { plan, raw, path } = call
  if (!call.resolvedRule || plan.dialect === "auto" || !isObjectLike(raw) || isRef(schema)) return undefined
  if (getPath(call.resolved, path) !== call.target) return undefined
  const field = call.options.schemaField
  const pointer = rawPointer(raw, field === "$" ? path : [...path, String(field)])
  if (pointer === undefined) return undefined
  const setup: Setup = { raw, plan, dialect: plan.dialect }
  const validator = documentValidator(setup, true)
  const node = validator.nodeAt(pointer)
  // the validator decodes `%` escapes in pointers: a key with one names another node or none, so a copy is validated
  if (node === undefined || node.raw !== getPath(raw, fromPointer(pointer))) return undefined
  return { setup, first: { validator, node, pointer } }
}

/** Spectral's way: one prepared copy (ids of non-schema objects dropped, required relaxed by scope) for every value. */
const onCopy = (call: OasExampleCall, schema: unknown, site: ItemsAt): SchemaResult[] => {
  const copy = jsonCopy(schema)
  cleanSchema(copy)
  relaxRequired(copy, site.scope === "request", site.scope === "response")
  const { plan, host } = call
  if (!isObject(copy)) throw host.invalidOptions("oasSchema", { schema: copy })
  return site.items.flatMap((item) => oasSchemaResults(item.value, copy, { plan, host, path: item.path }))
}

/** `oasExample`'s results; `undefined` when the target holds no value to validate. */
export const oasExampleResults = (call: OasExampleCall): SchemaResult[] | undefined => {
  const { target, options, path } = call
  let schema = schemaOf(call)
  if (call.oas2) schema = without2Required(schema)
  // what Spectral's copy throws for a schema JSON cannot copy (an object copies; it is copied when it is used)
  if (!isObjectLike(schema)) jsonCopy(schema)
  const scope = scopeOf(options, path)
  const items = options.type === "schema" ? schemaItems(options, target, path) : mediaItems(options, target, path)
  if (items.length === 0) return undefined
  const site: ItemsAt = { items, scope }
  const found = inPlace(call, schemaOf(call))
  return found === undefined ? onCopy(call, schema, site) : validateItems(site, found.setup, found.first)
}
