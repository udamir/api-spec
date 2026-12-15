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
  /** The `format` keyword and ajv-formats' `format*imum` are not checked, as Ajv's `validateFormats: false` (default false). */
  readonly ignoreFormats?: boolean
  /**
   * `$ref` as Ajv compiles it in one document: keywords next to it apply with it, a target is inlined or called as a
   * function (schema paths, evaluated properties). Default false: Spectral's resolved copy, siblings dropped.
   */
  readonly refSiblings?: boolean
  /** Ajv's `unicodeRegExp`: `pattern` and `patternProperties` compile with the `u` flag (Spectral: off; default false). */
  readonly unicodeRegExp?: boolean
  /** ajv-errors' `errorMessage` is not a keyword with allErrors either, as in an Ajv without ajv-errors (default false). */
  readonly ignoreErrorMessage?: boolean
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
  /** The dialect (Spectral's `schema` function option); `auto` or none: from `$schema`, else draft 7. */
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
