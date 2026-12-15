// Public types of the validator. Types only: no runtime code lives in this file.

import type { JsonPath, Segment } from "./base.ts"

/** The dialects of Spectral's `schema` function (`dialect` option); `auto` picks one from `$schema`. */
export type DialectName = "auto" | "draft4" | "draft6" | "draft7" | "draft2019-09" | "draft2020-12"

/** An error object exactly as Ajv 8 builds it (without `schema`/`parentSchema`/`data`, which Spectral never reads). */
export interface AjvError {
  /** JSON pointer of the invalid value in the validated data (`""` for the value itself). */
  instancePath: string
  /** URI fragment of the failing keyword in the schema (`#/properties/name/type`). */
  schemaPath: string
  /** The failing keyword (`type`, `required`, `errorMessage`, …). */
  keyword: string
  /** The keyword's parameters, as Ajv sets them (`{ type: "string" }`, `{ missingProperty: "id" }`, …). */
  params: Record<string, unknown>
  /** Ajv's message (`must be string`) or ajv-errors' message. */
  message: string
  /** The property name a `propertyNames` error is about. */
  propertyName?: string
  /** Set by ajv-errors on the errors an `errorMessage` replaced (they are listed in its `params.errors`). */
  emUsed?: boolean
}

/** What Ajv would throw while compiling a schema. `missing` marks a `MissingRefError` (an unresolvable `$ref`). */
export interface CompileIssue {
  /** The issue is a `MissingRefError`: a reference that cannot be resolved (or that Spectral's resolver cut). */
  readonly missing: boolean
  /** The message of the error Ajv throws. */
  readonly message: string
}

/** A result of Spectral's `schema` function before the engine adds code, severity and range. */
export interface SchemaResult {
  /** The message, as Spectral's function words it. */
  message: string
  /** Where the problem is: the path the caller passed, then the error's path inside the validated value. */
  path: Segment[]
}

/**
 * API side of a value in OpenAPI example validation: `request` (readOnly properties are not required), `response`
 * (writeOnly properties are not required), or `null` (neither: every `required` property is).
 */
export type Scope = "request" | "response" | null

/** Options of one validation call. */
export interface CheckOptions {
  /** API side: `request` (readOnly properties not required), `response` (writeOnly not required); none: `null`. */
  readonly scope?: Scope
  /** Ajv's `allErrors`. */
  readonly allErrors?: boolean
}

/** Options of standalone (inline schema) validation, with Spectral `schema` function semantics. */
export interface SchemaFunctionOptions extends CheckOptions {
  /** The dialect (Spectral's `schema` function option); `auto` or none: from `$schema`, else draft 7. */
  readonly dialect?: DialectName
  /** Spectral's `prepareResults` hook: called with the Ajv errors before they become messages; may mutate them. */
  readonly prepareResults?: (errors: AjvError[]) => void
  /**
   * A missing reference: `ignore` produces no result (Spectral's `rule.resolved`), `report` produces Ajv's message;
   * default: the validator's `missingRefs`.
   */
  readonly missingRefs?: "report" | "ignore"
}

/** Validation outcome: `null` when valid, Ajv's errors, a compile issue, or `"skip"` (Spectral reports nothing). */
export type CheckResult = AjvError[] | CompileIssue | "skip" | null

/** A path in Spectral results. */
export type ResultPath = JsonPath
