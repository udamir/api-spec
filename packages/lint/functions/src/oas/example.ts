// spectral-rulesets' `oasExample`: examples and defaults validated against their schema. On a resolved rule whose
// schema is a node of the document, the schema is validated in place with a DocumentValidator over the raw
// document (prepared once, request/response relaxation as an option); otherwise Spectral's copies are made.

import {
  getPath,
  isObject,
  isObjectLike,
  type FunctionContext,
  type FunctionResult,
  type JsonPath,
} from "@fast-lint/core"
import { oas2 } from "@fast-lint/model"
import {
  DocumentValidator,
  type CheckResult,
  type DialectName,
  type SchemaNode,
  type Scope,
} from "@fast-lint/validator"
import { checked, defineFunction, invalidOptions } from "../define/define.ts"
import {
  mediaItems,
  schemaItems,
  scopeKey,
  scopeOf,
  type ExampleOptions,
  type ValidationItem,
} from "./example-items.ts"
import { rawPointer } from "./locate.ts"
import { jsonCopy, OAS_SCHEMA_OPTIONS, oasSchemaResults, planOf, type OasPlan } from "./oas-schema.ts"
import { read } from "./operations.ts"
import { cleanSchema, relaxRequired } from "./traverse.ts"
import { collect, type Results } from "../results.ts"

const OPTIONS = checked<ExampleOptions>({
  type: "object",
  properties: { oasVersion: { enum: [2, 3] }, schemaField: { type: "string" }, type: { enum: ["media", "schema"] } },
  additionalProperties: false,
})

const validators = new WeakMap<object, Map<string, DocumentValidator>>()

interface Setup {
  readonly raw: object
  readonly plan: OasPlan
  readonly dialect: Exclude<DialectName, "auto">
}

/** The document's validator for a plan; `metaValidation: false` plays Ajv compiling a schema object it has seen. */
const documentValidator = ({ raw, plan, dialect }: Setup, metaValidation: boolean): DocumentValidator => {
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

interface Site {
  readonly target: object
  readonly schemaPath: JsonPath
  readonly items: readonly ValidationItem[]
  readonly scope: Scope
}

/** True when the target and its schema are nodes of the resolved tree (a schema left as a `$ref` is a cut cycle). */
const inResolvedTree = (site: Site, context: FunctionContext): boolean => {
  const resolved = context.documentInventory.resolved
  if (getPath(resolved, context.path) !== site.target) return false
  const schema = getPath(resolved, site.schemaPath)
  return isObject(schema) && typeof schema["$ref"] !== "string"
}

/** The in-place validation, or `null` when the schema is not a node of the raw document as Spectral resolved it. */
const inPlace = (site: Site, context: FunctionContext): Results | null => {
  const plan = planOf(context)
  const dialect = plan.dialect
  const raw = context.documentInventory.unresolved
  if (!context.rule.resolved || dialect === "auto" || !isObjectLike(raw)) return null
  if (!inResolvedTree(site, context)) return null
  const pointer = rawPointer(raw, site.schemaPath)
  const setup: Setup = { raw, plan, dialect }
  const validator = documentValidator(setup, true)
  const node = pointer === undefined ? undefined : validator.nodeAt(pointer)
  if (pointer === undefined || node === undefined) return null
  const run = (): FunctionResult[] => validateItems(site, setup, { validator, node, pointer })
  return run()
}

const isIssue = (outcome: CheckResult): boolean => outcome !== null && outcome !== "skip" && !Array.isArray(outcome)

/**
 * Every item against the schema at `pointer`. Spectral validates them all with one copy of the schema (OpenAPI 2.0:
 * one more copy per item): Ajv checks a schema object against the meta-schema on its first compile only, so after a
 * compile error the later items skip that check.
 */
interface Target {
  readonly validator: DocumentValidator
  readonly node: SchemaNode
  readonly pointer: string
}

const quietTarget = (setup: Setup, target: Target): Target => {
  const validator = documentValidator(setup, false)
  const node = validator.nodeAt(target.pointer)
  /* v8 ignore next -- both validators read the same raw document, so the node exists in both */
  return node === undefined ? target : { validator, node, pointer: target.pointer }
}

const validateItems = (site: Site, setup: Setup, first: Target): FunctionResult[] => {
  let target = first
  let compiled = false
  const results: FunctionResult[] = []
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

/** Spectral's copy: OpenAPI 2.0 drops a boolean `required`, then `cleanSchema` and `relaxRequired`. */
const prepareCopy = (schema: unknown, site: Site, context: FunctionContext): unknown => {
  let source = schema
  if (context.document.formats?.has(oas2) === true) {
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
  relaxRequired(copy, site.scope === "request", site.scope === "response")
  return copy
}

/**
 * Memoizable by `scopeKey`: the results depend on the target, the options, the document's formats and the scope, and
 * all start with `context.path` (Spectral's resolved tree repeats a shared schema's examples at every referencing
 * place; the target object of each repeat is the same node, in place or not).
 */
export const oasExample = defineFunction(
  { name: "oasExample", memoKey: scopeKey, input: checked<object>({ type: "object" }), options: OPTIONS },
  (target, options, context) => {
    const field = options.schemaField === "$" ? undefined : String(options.schemaField)
    const items =
      options.type === "schema" ? schemaItems(options, target, context.path) : mediaItems(options, target, context.path)
    const schemaPath = field === undefined ? context.path : [...context.path, field]
    const site: Site = { target, schemaPath, items, scope: scopeOf(options, context.path) }
    const fast = items.length === 0 ? null : inPlace(site, context)
    if (fast !== null) return fast
    const copy = prepareCopy(field === undefined ? target : read(target, field), site, context)
    if (items.length === 0) return undefined
    if (!isObject(copy)) throw invalidOptions("oasSchema", OAS_SCHEMA_OPTIONS.schema, { schema: copy })
    return collect(items.map((item) => oasSchemaResults(item.value, copy, { ...context, path: item.path })))
  },
)
