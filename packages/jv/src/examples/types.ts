// Public types of `@api-spec/jv/examples`, the example-validation engine. Types only: no runtime code lives here.

import type { JsonPath, Segment } from "../base.ts"
import type { CoreParameters, MetaValidation } from "../parameters.ts"
import type { AjvError, DialectName, Scope } from "../types.ts"

export type { JsonPath, Scope, Segment }

/**
 * The preset whose values the validation starts from (`presets`):
 * - `spectral`: spectral-rulesets' `oasExample` / `asyncApi2MessageExamplesValidation` / parser-js message examples
 *   (Spectral's items, Ajv options and better-ajv-errors wording, OpenAPI 2.0 `x-nullable` and 3.0 `nullable`);
 * - `redocly`: Redocly CLI's Ajv fork (a 2020-12 view of the bundle, `cycles: "follow"`, `discriminator: true`,
 *   `multipleOfPrecision: 6`, `u`-flag patterns, `$ref` siblings applied in every version, no ajv-errors
 *   `errorMessage`, closed objects outside composition branches, its wording, `suggest`, "Example validation errored"
 *   compile reports);
 * - `native`: Spectral's verdicts with aspec lint's wording, `$ref` siblings applied from OpenAPI 3.1 (and JSON
 *   Schema 2019-09) on;
 * - `ajv`: a plain Ajv 8.20.0 with ajv-formats (Ajv's verdicts and messages, one result per error) on the native items.
 */
export type Semantics = "spectral" | "redocly" | "native" | "ajv"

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

/**
 * When a schema is checked against its meta-schema: the core values (`MetaValidation`), or `firstPerSite`, Spectral's
 * `oasExample` on OpenAPI documents: a site's values are one call, which compiles the schema once, so only the
 * site's first value is checked (in OpenAPI 2.0, where Spectral compiles a fresh copy per value, every value is); a
 * single `validate` is a call of its own (checked). A compile issue is then a result of the value (`templates.invalid`,
 * kind `invalid`), as Spectral reports it. With `closed`, `firstPerSite` is `every`.
 */
export type ExampleMetaValidation = MetaValidation | "firstPerSite"

/** What a detail formatter knows of an error besides the error. */
export interface DetailContext {
  /** The item's value. */
  readonly value: unknown
  /** The written path of the result (the item's path, then the error's instance path). */
  readonly path: JsonPath
  /** The errors of the result: one, or (`errors: "grouped"`) every `enum` error of a level. */
  readonly errors: readonly AjvError[]
}

/** A wording of one error of a result (the first of its group). */
export type DetailFormatter = (error: AjvError, context: DetailContext) => string

/** The message templates; `{name}` placeholders, other text literal. */
export interface Templates {
  /** A value that fails its schema: `{detail}` (the error's text), `{subject}` (`Default` for a `default`, else `Example`). */
  readonly invalid?: string
  /** A schema that does not compile: `{detail}`, `{details}` (every problem's text joined), `{subject}`. */
  readonly errored?: string
  /** The detail of a value that is not there: `{name}` (the quoted last segment of its path, else `the value`). */
  readonly missing?: string
}

/** How results are worded and placed. */
export interface Wording {
  /**
   * Which errors become results: `grouped` as better-ajv-errors groups them (a tree by instance path, redundant
   * `anyOf` levels and enum-only levels with siblings dropped, all `enum` errors of a level in one result), or `each`
   * Ajv error in Ajv's order (Redocly, Ajv).
   */
  readonly errors?: "grouped" | "each"
  /**
   * The text of one error: `betterAjv` (better-ajv-errors' text: Spectral, native), `ajvAnnotated` (Ajv's message with
   * Redocly's additions: `type ` before type errors, `` `name` property `` before a member's error, an enum's values,
   * the unexpected member's name), `ajv` (Ajv's message), or a function. A function makes the outcome memo key on the
   * whole path of the value and the validator cache key on the function's identity.
   */
  readonly detail?: "betterAjv" | "ajvAnnotated" | "ajv" | DetailFormatter
  /**
   * Spectral's `schema` function notes: an array item's `"N" property` named `Item at index N`, and a note after an
   * unmatched `oneOf`/`anyOf`.
   */
  readonly notes?: boolean
  /**
   * Suggestions of an `enum` error: `closest` joins the closest allowed string to the text (`. Did you mean "x"?`),
   * `allowed` lists every allowed value in the result's `suggest` (Redocly), `none`.
   */
  readonly suggestions?: "none" | "closest" | "allowed"
  /** An unexpected member (`additionalProperties`, `unevaluatedProperties`) is reported at its key (Redocly's `reportOnKey`). */
  readonly extraAtKey?: boolean
  /** Result paths decode `~1` and `~0` in the error's instance path (Redocly); default: the pointer split on `/` as written. */
  readonly decodePaths?: boolean
  /**
   * `oneSentence`: the detail on one line and in one sentence (whitespace collapsed, `. X` joined as `; x`, trailing
   * periods dropped; quoted strings as written), aspec lint's style.
   */
  readonly normalize?: "none" | "oneSentence"
  /** The message templates (merged one by one over the preset's). */
  readonly templates?: Templates
}

/** The members of a site that hold example values. */
export type ItemMember = "example" | "examples" | "x-example" | "default"

/**
 * Which values of a site of one kind are items. Media types, parameters, headers and responses hold `example` and an
 * `examples` map; schemas `example`, an `examples` array, `default` (and `x-example`); AsyncAPI messages the
 * `payload` and `headers` of each example (every error); GraphQL arguments and input fields their `default`.
 */
export interface ItemRules {
  /** The members read, in order (media types: `example`, `examples`; schemas: `example`, `examples`, `default`). */
  readonly members?: readonly ItemMember[]
  /** A media type's, parameter's or header's `example` hides its `examples` (Spectral, Redocly's media types). */
  readonly exampleHidesExamples?: boolean
  /** The `examples` map holds Example Objects (`exampleObjects`, OpenAPI 3) or the values themselves (`values`, OpenAPI 2.0 by MIME type). */
  readonly examplesMap?: "exampleObjects" | "values"
  /** An `examples` array is read as a map of its indexes (Spectral's `Object.keys` of any object). */
  readonly arrayAsMap?: boolean
  /** The members of an Example Object that hold its value, the first defined wins (default `dataValue`, then `value`). */
  readonly valueFields?: readonly ("dataValue" | "value")[]
  /** An Example Object with `externalValue` is not validated. */
  readonly skipExternal?: boolean
  /** An Example Object without a value is an item without a value: reported with `templates.missing` (Spectral). */
  readonly reportMissingValue?: boolean
  /**
   * A `$ref` member of an `examples` map: `atTarget` followed and validated at the target's path (shared by every site
   * that reaches it; default), `inPlace` resolved and validated at the site (Spectral), `skip` not followed: read as
   * written, so only a value next to the `$ref` is validated, and none is a missing value (Redocly's parameters).
   */
  readonly exampleRefs?: "inPlace" | "atTarget" | "skip"
  /** A media type's `example` that is a `$ref` is followed to the target's path (Redocly); default: validated at the site. */
  readonly exampleRefAtTarget?: boolean
  /** Sites without a request or response side have no items (Redocly's media types). */
  readonly requireSide?: boolean
  /** Sites without a `schema` member have items too (Spectral; they validate to nothing). */
  readonly withoutSchema?: boolean
  /** The API side of the items: the site's, always `request` (Redocly's parameters), always `response`, or `none`. */
  readonly side?: "site" | "request" | "response" | "none"
  /** An `examples` array item is reported at the index of its first equal entry (Redocly's `indexOf`; a parity quirk). */
  readonly duplicatesAtFirstIndex?: boolean
  /**
   * A schema that does not compile is reported at the site's `schema` child with `compileIssueAt: "schema"` (Redocly's
   * schema rule, `parentLocation.child('schema')`; a parity quirk); default: at the schema itself.
   */
  readonly erroredAtChild?: boolean
  /** A schema's `example: null` is skipped when the schema is typed and `nullable: true` (Redocly; a parity quirk). */
  readonly skipNullOfNullable?: boolean
  /** An AsyncAPI message's `payload` is validated only when its `schemaFormat` is a JSON Schema format (native). */
  readonly jsonSchemaFormatsOnly?: boolean
}

/**
 * Every parameter of the example engine: the core parameters of the document validator (`CoreParameters`; its
 * `metaValidation` widened with `firstPerSite`), the dialects, the closing of objects, the item rules per site kind and
 * the wording. A preset (`presets`) gives a value to each; options override them (`ExampleValidatorOptions`).
 */
export interface ExampleParameters extends Omit<CoreParameters, "metaValidation" | "defaultDialect"> {
  /** When a schema is checked against its meta-schema. */
  readonly metaValidation?: ExampleMetaValidation
  /** The dialect of each version's schemas (merged one by one over the preset's). `closed` validates in 2020-12. */
  readonly dialects?: Partial<Record<ExampleVersion, Exclude<DialectName, "auto">>>
  /** OpenAPI 3.1 and 3.2: the dialect `jsonSchemaDialect` names, when it names a JSON Schema draft (Spectral). */
  readonly readJsonSchemaDialect?: boolean
  /**
   * Objects that declare `properties` or `patternProperties` are closed (`unevaluatedProperties: false`), except
   * `allOf` branches and anything below `anyOf`, `oneOf` or `not`: Redocly's `defaultUnevaluatedProperties`. Validates
   * in JSON Schema 2020-12 (OpenAPI 2.0/3.0 draft-4 bounds rewritten).
   */
  readonly closed?: boolean
  /** Every error of every value (Redocly); default: the first, except AsyncAPI message examples (always every error). */
  readonly allErrors?: boolean
  /** A `$ref` example value: `resolve`d and validated as its target (Spectral, native), or validated `literal`ly (Redocly). */
  readonly refValues?: "resolve" | "literal"
  /** Where a schema that does not compile is reported: at the `value`, or at the `schema` (Redocly). */
  readonly compileIssueAt?: "value" | "schema"
  /** A `readOnly` member in a request example or a `writeOnly` member in a response example is a problem (Redocly). */
  readonly forbidScopedMembers?: boolean
  /** How results are worded and placed (merged one level over the preset's, `templates` too). */
  readonly wording?: Wording
  /** The item rules per site kind (merged per kind, then per field, over the preset's); `null`: the kind has no items. */
  readonly items?: Partial<Record<SiteKind, ItemRules | null>>
}

/** Item rules with every member set. */
export type ResolvedItemRules = Readonly<Required<ItemRules>>

/** A wording with every member set. */
export type ResolvedWording = Readonly<
  Required<Omit<Wording, "templates">> & { templates: Readonly<Required<Templates>> }
>

/** The parameters of one validator, every member set (presets and `ExampleValidator.parameters`). Frozen. */
export interface ResolvedExampleParameters extends Readonly<
  Required<Omit<ExampleParameters, "multipleOfPrecision" | "wording" | "items" | "dialects">>
> {
  /** Ajv's `multipleOfPrecision`, `undefined` for none. */
  readonly multipleOfPrecision: number | undefined
  /** The dialect of every version's schemas. */
  readonly dialects: Readonly<Record<ExampleVersion, Exclude<DialectName, "auto">>>
  /** The wording, every member set. */
  readonly wording: ResolvedWording
  /** The item rules of every site kind; `null`: the kind has no items. */
  readonly items: Readonly<Record<SiteKind, ResolvedItemRules | null>>
}

/** Options of `exampleValidator`: the validators of one document are shared per equal options. */
export interface ExampleValidatorOptions extends ExampleParameters {
  /** The preset the parameters start from (default `native`). */
  readonly semantics?: Semantics
  /** The document's specification and version. */
  readonly version: ExampleVersion
  /** Parameters merged over the preset before the options' own (a host-defined preset: `{ ...presets.native(v), … }`). */
  readonly parameters?: ExampleParameters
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
  /** Validate with every error (Spectral's AsyncAPI functions), else the parameters' `allErrors`. */
  readonly allErrors?: boolean
  /** Where a schema that does not compile is reported with `compileIssueAt: "schema"` (default: the schema pointer). */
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
  /** The message, in the parameters' wording. */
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
  /** The preset its parameters start from. */
  readonly semantics: Semantics
  /** The parameters it validates with, resolved for its version (frozen). */
  readonly parameters: ResolvedExampleParameters
  /** The document's specification and version. */
  readonly version: ExampleVersion
  /** The example items of one site, as the semantics finds them. */
  itemsAt(kind: SiteKind, value: unknown, at: JsonPath, scope: Scope): readonly ExampleItem[]
  /** Validates one item; memoized per (schema node, value object, scope): a shared value is validated once. */
  validate(item: ExampleItem): readonly ExampleResult[]
  /** Every item of a site, validated. */
  validateSite(kind: SiteKind, value: unknown, at: JsonPath, scope: Scope): readonly ExampleResult[]
}
