// Public types of the validator. Types only: no runtime code lives in this file.

import type { JsonPath, Segment } from "@fast-lint/core"

/** The dialects of Spectral's `schema` function (`dialect` option); `auto` picks one from `$schema`. */
export type DialectName = "auto" | "draft4" | "draft6" | "draft7" | "draft2019-09" | "draft2020-12"

/** An error object exactly as Ajv 8 builds it (without `schema`/`parentSchema`/`data`, which Spectral never reads). */
export interface AjvError {
  instancePath: string
  schemaPath: string
  keyword: string
  params: Record<string, unknown>
  message: string
  propertyName?: string
  /** Set by ajv-errors on the errors an `errorMessage` replaced (they are listed in its `params.errors`). */
  emUsed?: boolean
}

/** What Ajv would throw while compiling a schema. `missing` marks a `MissingRefError` (an unresolvable `$ref`). */
export interface CompileIssue {
  readonly missing: boolean
  readonly message: string
}

/** A result of Spectral's `schema` function before the engine adds code, severity and range. */
export interface SchemaResult {
  message: string
  path: Segment[]
}

/** Request/response context of OpenAPI example validation: which properties `required` ignores. */
export type Scope = "none" | "request" | "response"

/** Options of one validation call. */
export interface CheckOptions {
  /** OpenAPI request (readOnly properties not required) or response (writeOnly properties not required). */
  readonly scope?: Scope
  /** Ajv's `allErrors`. */
  readonly allErrors?: boolean
}

/** Options of a document-bound validator. */
export interface DocumentValidatorOptions {
  /** Dialect of the document's schemas: `draft4` for OpenAPI 2.0/3.0, `draft2020-12` for 3.1/3.2, `draft7` for AsyncAPI. */
  readonly dialect?: Exclude<DialectName, "auto">
  /** OpenAPI 2.0: `x-nullable: true` means `nullable: true` (oasSchema's rewrite). */
  readonly oas2?: boolean
  /** OpenAPI 2.0/3.0: type errors of nullable schemas end with `,null` (oasSchema's `rewriteNullable`). */
  readonly nullableMessage?: boolean
  /** Validate every schema against the dialect's meta-schema as Ajv's compile does (default true). */
  readonly metaValidation?: boolean
  /**
   * References on cycles: `cut` as Spectral's resolver leaves them (the default; Ajv cannot compile a schema that
   * reaches one), or `follow` as Ajv follows them in one schema document (Redocly's example rules).
   */
  readonly cycles?: "cut" | "follow"
  /** Ajv's `multipleOfPrecision`: `multipleOf` holds when the quotient is within `1e-<digits>` of an integer. */
  readonly multipleOfPrecision?: number
  /**
   * Ajv's `discriminator` option as Redocly's Ajv fork implements the keyword: the tag selects the `oneOf` (else
   * `anyOf`) branch by `mapping` or by its tag property's `const`/`enum`; what the fork cannot compile is a compile
   * issue with the fork's message.
   */
  readonly discriminator?: boolean
  /**
   * Objects of the document read as other objects: a changed view of the document without copying it (Redocly's
   * closed schemas). Every schema object, reference target and the search for cut references read through it; meta-schema
   * validation and the nullable message do not, so it needs `metaValidation: false` and no `nullableMessage`.
   */
  readonly overlay?: ReadonlyMap<object, object>
}

/** Options of standalone (inline schema) validation, with Spectral `schema` function semantics. */
export interface SchemaFunctionOptions extends CheckOptions {
  readonly dialect?: DialectName
  /** Spectral's `prepareResults` hook: called with the Ajv errors before they become messages; may mutate them. */
  readonly prepareResults?: (errors: AjvError[]) => void
  /** Spectral's `rule.resolved`: a missing reference produces no result instead of Ajv's message. */
  readonly resolved?: boolean
}

/** Validation outcome: `null` when valid, Ajv's errors, a compile issue, or `"skip"` (Spectral reports nothing). */
export type CheckResult = AjvError[] | CompileIssue | "skip" | null

/** A path in Spectral results. */
export type ResultPath = JsonPath
