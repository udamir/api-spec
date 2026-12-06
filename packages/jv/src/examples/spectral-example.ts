// spectral-rulesets' `oasExample`: examples and defaults validated against their schema. On a resolved rule whose
// schema is a node of the document, the schema is validated in place with a DocumentValidator over the raw
// document (prepared once per document and plan, request/response relaxation as an option); otherwise Spectral's
// copies are made.

import { isObject, isObjectLike, type JsonPath } from "../base.ts"
import { DocumentValidator } from "../document.ts"
import type { SNode } from "../node.ts"
import type { CheckResult, DialectName, SchemaResult, Scope } from "../types.ts"
import { getPath, read } from "./json.ts"
import { rawPointer } from "./locate.ts"
import { mediaItems, schemaItems, scopeOf, type ExampleOptions, type ValidationItem } from "./spectral-items.ts"
import { jsonCopy, oasSchemaResults, type SpectralHost, type SpectralPlan } from "./spectral-schema.ts"
import { cleanSchema, relaxRequired } from "./spectral-traverse.ts"

const validators = new WeakMap<object, Map<string, DocumentValidator>>()

/** The validator setup of a document: its raw root and plan (the dialect is a concrete one). */
export interface Setup {
  readonly raw: object
  readonly plan: SpectralPlan
  readonly dialect: Exclude<DialectName, "auto">
}

/** The document's validator for a plan; `metaValidation: false` plays Ajv compiling a schema object it has seen. */
export const documentValidator = ({ raw, plan, dialect }: Setup, metaValidation: boolean): DocumentValidator => {
  const byPlan = validators.get(raw) ?? new Map<string, DocumentValidator>()
  validators.set(raw, byPlan)
  const key = `${dialect}:${plan.oas2}:${plan.nullable}:${metaValidation}`
  let validator = byPlan.get(key)
  if (validator === undefined) {
    const nullableMessage = plan.nullable
    validator = new DocumentValidator(raw, { dialect, oas2: plan.oas2, nullableMessage, metaValidation })
    byPlan.set(key, validator)
  }
  return validator
}

/** One validation target: the validator, the schema's node and its pointer. */
export interface Target {
  readonly validator: DocumentValidator
  readonly node: SNode
  readonly pointer: string
}

/** The items of one site and their scope. */
export interface ItemsAt {
  readonly items: readonly ValidationItem[]
  readonly scope: Scope
}

const isIssue = (outcome: CheckResult): boolean => outcome !== null && outcome !== "skip" && !Array.isArray(outcome)

const quietTarget = (setup: Setup, target: Target): Target => {
  const validator = documentValidator(setup, false)
  const node = validator.nodeAt(target.pointer)
  /* v8 ignore next -- both validators read the same raw document, so the node exists in both */
  return node === undefined ? target : { validator, node, pointer: target.pointer }
}

/**
 * Every item against the schema at the target. Spectral validates them all with one copy of the schema (OpenAPI 2.0:
 * one more copy per item): Ajv checks a schema object against the meta-schema on its first compile only, so after a
 * compile error the later items skip that check.
 */
export const validateItems = (site: ItemsAt, setup: Setup, first: Target): SchemaResult[] => {
  let target = first
  let compiled = false
  const results: SchemaResult[] = []
  for (const item of site.items) {
    const found = target.validator.results(target.node, item.value, item.path, { scope: site.scope })
    for (const result of found) results.push(result)
    if (item.value === undefined || compiled || setup.plan.oas2) continue
    compiled = true
    if (found.length > 0 && isIssue(target.validator.check(target.node, item.value, { scope: site.scope })))
      target = quietTarget(setup, target)
  }
  return results
}

/** One oasExample call: the function's input, options and context as Spectral gives them. */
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

interface Site extends ItemsAt {
  readonly schemaPath: JsonPath
}

/** True when the target and its schema are nodes of the resolved tree (a schema left as a `$ref` is a cut cycle). */
const inResolvedTree = (site: Site, call: OasExampleCall): boolean => {
  if (getPath(call.resolved, call.path) !== call.target) return false
  const schema = getPath(call.resolved, site.schemaPath)
  return isObject(schema) && typeof schema["$ref"] !== "string"
}

/** The in-place validation, or `null` when the schema is not a node of the raw document as Spectral resolved it. */
const inPlace = (site: Site, call: OasExampleCall): SchemaResult[] | null => {
  const { plan, raw } = call
  const dialect = plan.dialect
  if (!call.resolvedRule || dialect === "auto" || !isObjectLike(raw)) return null
  if (!inResolvedTree(site, call)) return null
  const pointer = rawPointer(raw, site.schemaPath)
  const setup: Setup = { raw, plan, dialect }
  const validator = documentValidator(setup, true)
  const node = pointer === undefined ? undefined : validator.nodeAt(pointer)
  if (pointer === undefined || node === undefined) return null
  return validateItems(site, setup, { validator, node, pointer })
}

/** Spectral's copy: OpenAPI 2.0 drops a boolean `required`, then `cleanSchema` and `relaxRequired`. */
const prepareCopy = (schema: unknown, scope: Scope, oas2: boolean): unknown => {
  let source = schema
  if (oas2) {
    if (!isObjectLike(schema))
      throw new TypeError(`Cannot use 'in' operator to search for 'required' in ${String(schema)}`)
    if (typeof read(schema, "required") === "boolean") {
      const rest: Record<string, unknown> = { ...schema }
      Reflect.deleteProperty(rest, "required")
      source = rest
    }
  }
  const copy = jsonCopy(source)
  cleanSchema(copy)
  relaxRequired(copy, scope === "request", scope === "response")
  return copy
}

/**
 * oasExample's results: `undefined` for a site without items. Memoizable by `scopeKey`: the results depend on the
 * target, the options, the document's formats and the scope, and all start with `path`.
 */
export const oasExampleResults = (call: OasExampleCall): SchemaResult[] | undefined => {
  const { target, options, path } = call
  const field = options.schemaField === "$" ? undefined : String(options.schemaField)
  const items = options.type === "schema" ? schemaItems(options, target, path) : mediaItems(options, target, path)
  const schemaPath = field === undefined ? path : [...path, field]
  const site: Site = { schemaPath, items, scope: scopeOf(options, path) }
  const fast = items.length === 0 ? null : inPlace(site, call)
  if (fast !== null) return fast
  const copy = prepareCopy(field === undefined ? target : read(target, field), site.scope, call.oas2)
  if (items.length === 0) return undefined
  if (!isObject(copy)) throw call.host.invalidOptions("oasSchema", { schema: copy })
  return items.flatMap((item) =>
    oasSchemaResults(item.value, copy, { plan: call.plan, host: call.host, path: item.path }),
  )
}
