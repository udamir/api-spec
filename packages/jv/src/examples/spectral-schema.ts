// Reproduces the results of Spectral 6.17.1's `schema` function (spectral-functions 1.11.1) and of spectral-rulesets
// 1.23.1's `oasSchema` as the example functions call them; written from their observed output and the tests. The
// `schema` call: option check, `must exist` for an undefined value, the validator's outcome in Spectral's wording (a
// missing reference reported only on unresolved rules). `oasSchema`: the document's dialect, OpenAPI 2.0's
// `x-nullable` on a JSON copy of the schema, `,null` after the type errors of nullable schemas (2.0 and 3.0).

import { isObject, isObjectLike, type JsonPath } from "../base.ts"
import { rewriteNullable, schemaResults } from "../spectral-results.ts"
import { issueResults, SchemaValidator } from "../standalone.ts"
import type { AjvError, DialectName, SchemaResult } from "../types.ts"
import { nullableFromExtension } from "./spectral-traverse.ts"

/** How `oasSchema` validates for the document's formats. */
export interface SpectralPlan {
  /** The dialect of the document's schemas. */
  readonly dialect: DialectName
  /** oasSchema's `rewriteNullable` (OpenAPI 2.0 and 3.0). */
  readonly nullable: boolean
  /** The OpenAPI 2.0 copy with `x-nullable` rewritten. */
  readonly oas2: boolean
}

/** What a rule call brings from its host. */
export interface SpectralHost {
  /** The validator of the document inventory (Spectral keeps its Ajv instances per inventory). */
  readonly validator: SchemaValidator
  /** Spectral's `rule.resolved`: a missing reference gives no result. */
  readonly resolved: boolean
  /** The error Spectral throws for invalid options of a called function (`schema`, `oasSchema`). */
  readonly invalidOptions: (fn: string, options: Readonly<Record<string, unknown>>) => Error
}

/** A host outside the linter: its own validator, a resolved rule, option errors as TypeErrors. */
export const standaloneHost = (): SpectralHost => ({
  validator: new SchemaValidator(),
  resolved: true,
  invalidOptions: (fn) => new TypeError(`${fn}: invalid options`),
})

/** The options of one `schema` call. */
export interface SchemaCall {
  readonly schema: object
  readonly dialect?: DialectName
  readonly allErrors?: boolean
  /** Called with Ajv's errors before they become results; may change them (Spectral's internal hook). */
  readonly prepareResults?: (errors: AjvError[]) => void
}

/** The results of one `schema` call; `issue`: the schema did not compile (or validating it threw). */
export interface SchemaRun {
  readonly results: SchemaResult[]
  readonly issue: boolean
}

const MUST_EXIST = '#{{print("property")}}must exist'

/** The `schema` function on a schema that passed its option check. */
export const runSchema = (host: SpectralHost, value: unknown, call: SchemaCall, path: JsonPath): SchemaRun => {
  if (value === undefined) return { results: [{ path: [...path], message: MUST_EXIST }], issue: false }
  let outcome
  try {
    outcome = host.validator.check(call.schema, value, call)
  } catch (error) {
    if (!(error instanceof Error)) throw new Error("Unexpected error", { cause: error })
    return { results: [{ message: error.message, path: [...path] }], issue: true }
  }
  if (outcome === null || outcome === "skip") return { results: [], issue: outcome === "skip" }
  if (!Array.isArray(outcome)) return { results: issueResults(outcome, path, host.resolved), issue: true }
  call.prepareResults?.(outcome)
  return { results: schemaResults(outcome, path, value), issue: false }
}

/** The `schema` function with `allErrors` (the AsyncAPI functions' call): the schema option is checked first. */
export const allErrorsResults = (
  host: SpectralHost,
  value: unknown,
  schema: unknown,
  path: JsonPath,
): SchemaResult[] => {
  if (!isObject(schema)) throw host.invalidOptions("schema", { allErrors: true, schema })
  return runSchema(host, value, { schema, allErrors: true }, path).results
}

/** A copy as `JSON.parse(JSON.stringify(value))` makes it (and throws for what it cannot copy). */
export const jsonCopy = (value: unknown): unknown => {
  if (typeof value === "string" || typeof value === "boolean" || value === null) return value
  if (typeof value === "number" && Number.isFinite(value)) return value === 0 ? 0 : value
  // JSON.stringify gives undefined for undefined, functions and symbols: JSON.parse then throws its SyntaxError for the
  // text "undefined", as Spectral's copy does
  return JSON.parse(JSON.stringify(value))
}

/** OpenAPI 2.0 copies of schemas with `x-nullable` rewritten, kept while they compile (a fresh copy recompiles). */
const oas2Copies = new WeakMap<object, unknown>()

const oas2Copy = (schema: object): unknown => {
  if (oas2Copies.has(schema)) return oas2Copies.get(schema)
  const copy = jsonCopy(schema)
  nullableFromExtension(copy)
  oas2Copies.set(schema, copy)
  return copy
}

/** Where the value is validated and how the document's formats validate. */
export interface OasSchemaCall {
  /** How the document's formats validate. */
  readonly plan: SpectralPlan
  /** The rule host: its document's Ajv instances. */
  readonly host: SpectralHost
  /** `context.path`: where the value is. */
  readonly path: JsonPath
}

/** `oasSchema`'s results for `value` against its `schema` option (the caller checked the option's type). */
export const oasSchemaResults = (value: unknown, schema: unknown, call: OasSchemaCall): SchemaResult[] => {
  const { plan, host, path } = call
  // Spectral copies the schema for every call; a copy is reused only while it compiles, so that a schema Ajv rejects
  // is compiled (and reported) anew each time, as a fresh copy is
  const used = plan.oas2 ? (isObjectLike(schema) ? oas2Copy(schema) : jsonCopy(schema)) : schema
  if (!isObject(used)) throw host.invalidOptions("schema", { schema: used })
  const prepareResults = (errors: AjvError[]): void => rewriteNullable(used, errors)
  const options: SchemaCall = plan.nullable
    ? { schema: used, dialect: plan.dialect, prepareResults }
    : { schema: used, dialect: plan.dialect }
  const run = runSchema(host, value, options, path)
  if (run.issue && plan.oas2 && isObjectLike(schema)) oas2Copies.delete(schema)
  return run.results
}
