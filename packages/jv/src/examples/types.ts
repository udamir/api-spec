// Public types of `@api-spec/jv/examples`, the example-validation engine. Types only: no runtime code lives here.

import type { JsonPath, Segment } from "../base.ts"
import type { Scope } from "../types.ts"

export type { JsonPath, Scope, Segment }

/**
 * Whose semantics the validation reproduces:
 * - `spectral`: spectral-rulesets' `oasExample` / `asyncApi2MessageExamplesValidation` / parser-js message examples
 *   (Spectral's items, Ajv options and better-ajv-errors wording, OpenAPI 2.0 `x-nullable` and 3.0 `nullable`);
 * - `redocly`: Redocly CLI's Ajv fork (a 2020-12 view of the bundle, `cycles: "follow"`, `discriminator: true`,
 *   `multipleOfPrecision: 6`, closed objects outside composition branches, its wording, `suggest`, "Example
 *   validation errored" compile reports);
 * - `native`: Spectral's verdicts with aspec lint's wording; `closed: true` validates closed objects through a
 *   2020-12 copy of the bundle.
 */
export type Semantics = "spectral" | "redocly" | "native"

/** The document's specification and version (`oas2`, `oas3_0` … `oas3_2`, `async2`, `async3`, `arazzo1`, `graphapi1`). */
export type ExampleVersion = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3" | "arazzo1" | "graphapi1"

/** Where examples are: the kinds of the linter's kind trees whose values hold examples. */
export type SiteKind =
  | "oas:MediaType"
  | "oas:Parameter"
  | "oas:Header"
  | "oas:Schema"
  | "oas:Response"
  | "asyncapi:Message"
  | "asyncapi:Schema"
  | "arazzo:Schema"
  | "gql:Argument"
  | "gql:InputField"

/** A schema object of the document at its written path (the linter's schema nodes satisfy it). */
export interface SchemaPosition {
  /** The written path of the schema object in the document. */
  readonly path: JsonPath
  /** The schema object. */
  readonly value: unknown
}

/** Options of `exampleValidator`: the validators of one document are shared per equal options. */
export interface ExampleValidatorOptions {
  /** Whose items, verdicts and wording the validation reproduces. */
  readonly semantics: Semantics
  /** The document's specification and version. */
  readonly version: ExampleVersion
  /** Objects without `additionalProperties` are closed; default: `true` for Redocly (its default), else `false`. */
  readonly closed?: boolean
  /**
   * The schema positions of the document, for the views that close objects (Redocly, native `closed`); default: the
   * built-in table of schema positions per format (`schemaPositions`). A linter passes the schema nodes its walk saw.
   */
  readonly schemas?: () => readonly SchemaPosition[]
}

/** Which member of the site an item comes from (a host selects items by it: facets, options). */
export type ExampleMember = "example" | "examples" | "default" | "value" | "payload" | "headers"

/** One value to validate against one schema of the document. */
export interface ExampleItem {
  /** The schema: a local JSON pointer of the bundle (`/components/schemas/Pet`). */
  readonly schema: string
  /** The example value. */
  readonly value: unknown
  /** Written path of the value (results are below it). */
  readonly at: JsonPath
  /** API side: readOnly members are not required in requests, writeOnly members not in responses. */
  readonly scope: Scope
  /** The member of the site the value comes from. */
  readonly member: ExampleMember
  /** Validate with every error (Spectral's AsyncAPI functions), else the semantics' own setting. */
  readonly allErrors?: boolean
  /** Where a schema that does not compile is reported (Redocly: the schema; default). */
  readonly erroredAt?: JsonPath
  /**
   * The value can be reached from other sites (through a reference, or on a followed path): the validator memoizes
   * its results per source location. A value written at one site only is validated without the memo.
   */
  readonly shared?: boolean
}

/** Redocly's `suggest`: the allowed values of an `enum` error. */
export type Suggestion = string | number | boolean | null

/** One problem, at a written path of the bundle; the caller maps it to its origin. */
export interface ExampleResult {
  /** The written path in the bundle of the offending member (the caller maps it to its origin). */
  readonly path: JsonPath
  /** The message, in the semantics' wording. */
  readonly message: string
  /** Report at the key (Redocly's reportOnKey for unexpected members). */
  readonly onKey: boolean
  /** Redocly's `suggest`: the allowed values of an `enum` error. */
  readonly suggest?: readonly Suggestion[]
  /** `invalid`: the value fails the schema; `errored`: the schema does not compile. */
  readonly kind: "invalid" | "errored"
}

/** A site of a document that holds examples (the built-in site table's rows). */
export interface ExampleSite {
  /** The site's kind (where its examples are). */
  readonly kind: SiteKind
  /** The site's object (a media type, parameter, schema, …). */
  readonly value: unknown
  /** The written path of the site in the document. */
  readonly at: JsonPath
  /**
   * The API side: request bodies and parameters `request`, responses and their headers `response` (inverted in
   * callbacks and webhooks), otherwise `null`.
   */
  readonly scope: Scope
}

/** The example validator of one document (`exampleValidator`): finds the example items of sites and validates them. */
export interface ExampleValidator {
  /** The semantics it validates with. */
  readonly semantics: Semantics
  /** The document's specification and version. */
  readonly version: ExampleVersion
  /** The example items of one site, as the semantics finds them. */
  itemsAt(kind: SiteKind, value: unknown, at: JsonPath, scope: Scope): readonly ExampleItem[]
  /** Validates one item; memoized per (schema node, value object, scope): a shared value is validated once. */
  validate(item: ExampleItem): readonly ExampleResult[]
  /** Every item of a site, validated. */
  validateSite(kind: SiteKind, value: unknown, at: JsonPath, scope: Scope): readonly ExampleResult[]
}
