// Public types of the validator. Types only: no runtime code lives in this file.

import type { JsonPath, Segment } from "./base.ts"

/** The dialects of standalone validation (`dialect` option); `auto` picks one from `$schema`. */
export type DialectName = "auto" | "draft4" | "draft6" | "draft7" | "draft2019-09" | "draft2020-12"

/** A validation error object: where (instancePath, schemaPath), which keyword, its params and the message. */
export interface ValidationError {
  /** JSON pointer of the invalid value in the validated data (`""` for the value itself). */
  instancePath: string
  /** URI fragment of the failing keyword in the schema (`#/properties/name/type`). */
  schemaPath: string
  /** The failing keyword (`type`, `required`, `errorMessage`, …). */
  keyword: string
  /** The keyword's parameters (`{ type: "string" }`, `{ missingProperty: "id" }`, …). */
  params: Record<string, unknown>
  /** The keyword's message (`must be string`) or a custom `errorMessage` message. */
  message: string
  /** The property name a `propertyNames` error is about. */
  propertyName?: string
  /** Set on the errors an `errorMessage` replaced (they are listed in its `params.errors`). */
  emUsed?: boolean
}

/** What compiling a schema reports as a compile issue. `missing` marks a `MissingRefError` (an unresolvable `$ref`). */
export interface CompileIssue {
  /** The issue is a `MissingRefError`: a reference that cannot be resolved (or that was cut on a cycle). */
  readonly missing: boolean
  /** The message of the compile error. */
  readonly message: string
}

/** A result of a schema check before the engine adds code, severity and range. */
export interface SchemaResult {
  /** The message, worded for a lint result (from a validation error or the compile issue). */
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
  /** Collect every error instead of stopping at the first one. */
  readonly allErrors?: boolean
}

/** Options of standalone (inline schema) validation. */
export interface SchemaFunctionOptions extends CheckOptions {
  /** The dialect; `auto` or none: from `$schema`, else draft 7. */
  readonly dialect?: DialectName
  /** Hook called with the validation errors before they become messages; may mutate them. */
  readonly prepareResults?: (errors: ValidationError[]) => void
  /**
   * A missing reference: `ignore` produces no result, `report` produces the missing-reference message;
   * default: the validator's `missingRefs`.
   */
  readonly missingRefs?: "report" | "ignore"
}

/** Validation outcome: `null` when valid, the errors, a compile issue, or `"skip"` (nothing to report). */
export type CheckResult = ValidationError[] | CompileIssue | "skip" | null

/** A path in lint results. */
export type ResultPath = JsonPath
