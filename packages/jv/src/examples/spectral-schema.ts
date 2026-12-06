// Spectral's `schema` function body (better-ajv-errors messages, compile errors as messages) and spectral-rulesets'
// `oasSchema` (the dialect of the OpenAPI version, OpenAPI 2.0's `x-nullable`, `,null` in type errors of nullable
// schemas), as the example functions call them: on the Ajv instances of the host's document (`SchemaValidator`).

import { isObject, type JsonPath } from "../base.ts"
import { rewriteNullable, schemaResults } from "../spectral-results.ts"
import { issueResults, SchemaValidator } from "../standalone.ts"
import type { AjvError, DialectName, SchemaResult } from "../types.ts"
import { nullableFromExtension } from "./spectral-traverse.ts"

/** How oasSchema validates for the document's formats. */
export interface SpectralPlan {
  /** The dialect of the document's schemas. */
  readonly dialect: DialectName
  /** oasSchema's `rewriteNullable` (OpenAPI 2.0 and 3.0). */
  readonly nullable: boolean
  /** The OpenAPI 2.0 copy with `x-nullable` rewritten. */
  readonly oas2: boolean
}

/** What a Spectral host provides: its document's Ajv instances, the rule's `resolved`, its option errors. */
export interface SpectralHost {
  /** The validator of the document inventory (Spectral keeps its Ajv instances per inventory). */
  readonly validator: SchemaValidator
  /** Spectral's `rule.resolved`: a missing reference gives no result. */
  readonly resolved: boolean
  /** The error Spectral throws for invalid options of a called function (`schema`, `oasSchema`). */
  readonly invalidOptions: (fn: string, options: Readonly<Record<string, unknown>>) => Error
}

/** A host for a standalone document: its own Ajv instances, resolved rules, `TypeError`s for invalid options. */
export const standaloneHost = (): SpectralHost => ({
  validator: new SchemaValidator(),
  resolved: true,
  invalidOptions: (fn) => new TypeError(`${fn}: invalid options`),
})

/** Options of one `schema` call. */
export interface SchemaCall {
  readonly schema: object
  readonly dialect?: DialectName
  readonly allErrors?: boolean
  /** Called with Ajv's errors before they become results; may change them (Spectral's internal hook). */
  readonly prepareResults?: (errors: AjvError[]) => void
}

/** Results of one `schema` call, and whether the schema did not compile (Ajv threw). */
export interface SchemaRun {
  readonly results: SchemaResult[]
  readonly issue: boolean
}

const MUST_EXIST = '#{{print("property")}}must exist'

/** The body of Spectral's `schema` function, on the host's Ajv instances. */
export const runSchema = (host: SpectralHost, value: unknown, call: SchemaCall, path: JsonPath): SchemaRun => {
  if (value === undefined) return { results: [{ path: [...path], message: MUST_EXIST }], issue: false }
  try {
    const outcome = host.validator.check(call.schema, value, call)
    if (outcome === null || outcome === "skip") return { results: [], issue: outcome === "skip" }
    if (!Array.isArray(outcome)) return { results: issueResults(outcome, path, host.resolved), issue: true }
    call.prepareResults?.(outcome)
    return { results: schemaResults(outcome, path, value), issue: false }
  } catch (error) {
    if (!(error instanceof Error)) throw new Error("Unexpected error", { cause: error })
    return { results: [{ message: error.message, path: [...path] }], issue: true }
  }
}

/** Spectral's `schema` with `allErrors`, as the AsyncAPI functions call it (options validated: an object schema). */
export const allErrorsResults = (
  host: SpectralHost,
  value: unknown,
  schema: unknown,
  path: JsonPath,
): SchemaResult[] => {
  if (!isObject(schema)) throw host.invalidOptions("schema", { allErrors: true, schema })
  return runSchema(host, value, { allErrors: true, schema }, path).results
}

/** Spectral's `JSON.parse(JSON.stringify(value))`. */
export const jsonCopy = (value: unknown): unknown => {
  const copy: unknown = JSON.parse(JSON.stringify(value))
  return copy
}

/** OpenAPI 2.0 copies by source schema; dropped after a compile issue, which Spectral reports on every copy. */
const copies = new WeakMap<object, object>()

const oas2Copy = (host: SpectralHost, schema: object): object => {
  let copy = copies.get(schema)
  if (copy === undefined) {
    const json = jsonCopy(schema)
    if (!isObject(json)) throw host.invalidOptions("schema", { schema: json })
    copy = json
    nullableFromExtension(copy)
    copies.set(schema, copy)
  }
  return copy
}

const schemaCall = (schema: object, plan: SpectralPlan): SchemaCall =>
  plan.nullable
    ? { schema, dialect: plan.dialect, prepareResults: (errors: AjvError[]) => rewriteNullable(schema, errors) }
    : { schema, dialect: plan.dialect }

/** One oasSchema call: the plan of the document, the host, the path of the value. */
export interface OasSchemaCall {
  /** How the document's formats validate. */
  readonly plan: SpectralPlan
  /** The rule host: its document's Ajv instances. */
  readonly host: SpectralHost
  /** `context.path`: where the value is. */
  readonly path: JsonPath
}

/** oasSchema's results for one value (`schema` must be an object: Spectral's option validation throws otherwise). */
export const oasSchemaResults = (value: unknown, schema: unknown, call: OasSchemaCall): SchemaResult[] => {
  const { plan, host } = call
  if (schema === undefined && plan.oas2) throw new SyntaxError('"undefined" is not valid JSON')
  if (!isObject(schema)) throw host.invalidOptions("schema", { schema })
  const target = plan.oas2 ? oas2Copy(host, schema) : schema
  const outcome = runSchema(host, value, schemaCall(target, plan), call.path)
  if (outcome.issue) copies.delete(schema)
  return outcome.results
}
