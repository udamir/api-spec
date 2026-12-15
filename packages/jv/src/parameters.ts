// The engine parameters of the validators: every behaviour in which the engines jv reproduces (Ajv 8.20.0, Spectral
// 6.17.1, Redocly CLI 2.87.0's Ajv fork) differ, as one plain object. A vendor is a preset of these values; each
// validator resolves them once, when it is created, and picks its strategies from them.

import type { DialectName } from "./types.ts"

/**
 * When a schema is checked against its meta-schema:
 * - `off`: never (Redocly's example rules, a `DocumentValidator` given an overlay);
 * - `first`: on the first check of a schema object only, as Ajv's compile does (it caches by object and validates the
 *   schema once; Spectral's `schema` function);
 * - `every`: on every check (aspec lint's native rules, Spectral's examples of OpenAPI 2.0).
 */
export type MetaValidation = "off" | "first" | "every"

/**
 * The parameters both validators (`SchemaValidator`, `DocumentValidator`) read. Each is a behaviour in which the
 * engines jv reproduces differ; `presets` holds their values for Ajv and Spectral. Unless a member says otherwise,
 * the default is Spectral's behaviour, and a boolean's default is `false`.
 */
export interface CoreParameters {
  /**
   * Dialect of a standalone schema when the check names none (`dialect` absent or `auto`) and its `$schema` names no
   * JSON Schema draft (default `draft7`, Spectral's and Ajv's `Ajv` class; Ajv's `Ajv2020` class would be
   * `draft2020-12`). Standalone schemas only: a `DocumentValidator` takes its `dialect` option.
   */
  readonly defaultDialect?: Exclude<DialectName, "auto">
  /**
   * Each dialect knows only its own meta-schema, as a plain Ajv instance does: a draft-07 check of a schema whose
   * `$schema` names draft-06 or draft-04 fails with Ajv's `no schema with key or ref "…"`. Default `false`: Spectral's
   * draft-07 instance also knows draft-06 and checks a schema declaring draft-04 with the draft-04 meta-schema.
   */
  readonly isolatedMetaSchemas?: boolean
  /** When a schema is checked against its meta-schema (default: `first` for standalone schemas, `every` for documents). */
  readonly metaValidation?: MetaValidation
  /**
   * A boolean standalone schema (`true`, `false`) compiles, as Ajv compiles it; another non-object schema fails with
   * Ajv's `schema must be object or boolean`. Default `false`: every non-object schema fails with the message of
   * Spectral's schema cache, `Invalid value used as weak map key`. Standalone schemas only (a parity quirk of Spectral,
   * public so that every vendor behaviour can be chosen).
   */
  readonly acceptBooleanRoot?: boolean
  /**
   * A second, different standalone schema object with the `$id` of one checked before fails on its first check with
   * Ajv's `schema with key or id "…" already exists` (later checks of that object validate, as Ajv's cache then has
   * it). Default `false`: Spectral's `ajv.getSchema($id) ?? compile`, which silently reuses the first schema.
   * Standalone schemas only (a parity quirk of Spectral, public so that every vendor behaviour can be chosen).
   */
  readonly duplicateIdError?: boolean
  /** Ajv's `unicodeRegExp`: `pattern` and `patternProperties` compile with the `u` flag (Ajv: on; Spectral: off). */
  readonly unicodeRegExp?: boolean
  /** The `format` keyword and ajv-formats' `format*imum` are not checked, as Ajv's `validateFormats: false`. */
  readonly ignoreFormats?: boolean
  /**
   * `$ref` with other keywords next to it:
   * - `apply`: the keywords apply with the reference and schema paths go across references as Ajv's code has them
   *   (Ajv, JSON Schema 2019-09 and later, OpenAPI 3.1 and later);
   * - `drop`: the keywords are ignored, as in Spectral's resolved tree (draft-07 and older, OpenAPI 2.0 and 3.0).
   *
   * Default: `apply` for standalone schemas, `drop` for documents.
   */
  readonly refSiblings?: "drop" | "apply"
  /**
   * References on cycles: `cut` as Spectral's resolver leaves them (a schema that reaches one does not compile), or
   * `follow` as Ajv follows them in one schema document (Redocly). Default: `cut` for documents, `follow` for standalone
   * schemas.
   */
  readonly cycles?: "cut" | "follow"
  /**
   * A schema that does not compile because a reference is missing (or cut): `report` gives Ajv's message as a result,
   * `ignore` gives no result (Spectral's resolved rules, Redocly). Default: `report` for standalone schemas, `ignore`
   * for documents. Read where results are made (`results`, the example engine); `check` returns the raw outcome.
   */
  readonly missingRefs?: "report" | "ignore"
  /** Ajv's `multipleOfPrecision`: `multipleOf` holds when the quotient is within `1e-<digits>` of an integer (Redocly: 6). */
  readonly multipleOfPrecision?: number | undefined
  /**
   * Ajv's `discriminator` option as Redocly's Ajv fork implements the keyword: the tag selects the `oneOf` (else
   * `anyOf`) branch by `mapping` or by its tag property's `const`/`enum`; what the fork cannot compile is a compile
   * issue with the fork's message.
   */
  readonly discriminator?: boolean
  /** OpenAPI 2.0 schemas: `x-nullable: true` means `nullable: true` and a boolean `required` is ignored (Spectral's oasSchema). */
  readonly oas2?: boolean
  /** OpenAPI 2.0/3.0: type errors of `nullable: true` schemas end with `,null` (Spectral's oasSchema `rewriteNullable`). */
  readonly nullableMessage?: boolean
  /** ajv-errors' `errorMessage` is not a keyword, as in an Ajv without ajv-errors (Spectral registers it with allErrors). */
  readonly ignoreErrorMessage?: boolean
  /**
   * Members of the validated data are read as own members only: `required: ["toString"]` fails on `{}`. Default
   * `false`: every engine reads `data[name]` as Ajv's code does, inherited members included.
   */
  readonly ownPropertiesOnly?: boolean
  /**
   * Nesting of `validate` calls at which validation stops with Spectral's "Maximum call stack size exceeded" (default
   * 640, below what any V8 tier reaches before its own limit). Only lower values are safe.
   */
  readonly maxDepth?: number
}

/** The core parameters of one validator, every member set. */
export interface Core {
  readonly defaultDialect: Exclude<DialectName, "auto">
  readonly isolatedMetaSchemas: boolean
  readonly metaValidation: MetaValidation
  readonly acceptBooleanRoot: boolean
  readonly duplicateIdError: boolean
  readonly unicodeRegExp: boolean
  readonly ignoreFormats: boolean
  readonly refSiblings: "drop" | "apply"
  readonly cycles: "cut" | "follow"
  readonly missingRefs: "report" | "ignore"
  readonly multipleOfPrecision: number | undefined
  readonly discriminator: boolean
  readonly oas2: boolean
  readonly nullableMessage: boolean
  readonly ignoreErrorMessage: boolean
  readonly ownPropertiesOnly: boolean
  readonly maxDepth: number
}

/** The defaults of the core parameters that do not depend on the validator. */
const BASE = {
  defaultDialect: "draft7",
  isolatedMetaSchemas: false,
  acceptBooleanRoot: false,
  duplicateIdError: false,
  unicodeRegExp: false,
  ignoreFormats: false,
  multipleOfPrecision: undefined,
  discriminator: false,
  oas2: false,
  nullableMessage: false,
  ignoreErrorMessage: false,
  ownPropertiesOnly: false,
  maxDepth: 640,
} as const

/** The defaults of a standalone validator (`SchemaValidator`): Spectral's `schema` function. */
export const SCHEMA_DEFAULTS: Core = {
  ...BASE,
  metaValidation: "first",
  refSiblings: "apply",
  cycles: "follow",
  missingRefs: "report",
}

/** The defaults of a document validator (`DocumentValidator`): Spectral's resolved document. */
export const DOCUMENT_DEFAULTS: Core = {
  ...BASE,
  metaValidation: "every",
  refSiblings: "drop",
  cycles: "cut",
  missingRefs: "ignore",
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the defaults set every member of `Core`
const KEYS = Object.keys(SCHEMA_DEFAULTS) as readonly (keyof Core)[]

/** The parameters with every member set: the given ones (an `undefined` member counts as absent), else the defaults. */
export const resolveCore = (given: CoreParameters, defaults: Core): Core => {
  const core: Record<string, unknown> = {}
  for (const key of KEYS) core[key] = given[key] ?? defaults[key]
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every key of Core was set above
  return core as unknown as Core
}

/** The core parameters of the engines jv reproduces, to spread into the options of either validator. */
export interface CorePresets {
  /**
   * A plain Ajv 8.20.0 instance with ajv-formats 2.1.1 and without ajv-errors (the `Ajv` class: draft-07 by default):
   * its own meta-schema only, checked on the first compile, boolean schemas, duplicate `$id`s rejected, Unicode
   * patterns, `$ref` siblings applied, cycles followed, missing references reported, `errorMessage` not a keyword.
   */
  readonly ajv: Readonly<Required<Omit<CoreParameters, "multipleOfPrecision">>>
  /**
   * Spectral 6.17.1's `schema` function instances (the defaults of `SchemaValidator`): draft-07 by default with
   * draft-06 and draft-04 known, meta-schema checked on the first compile, no Unicode patterns, `$ref` siblings
   * applied, cycles followed, missing references reported (unless the rule is resolved), `errorMessage` with allErrors.
   */
  readonly spectral: Readonly<Required<Omit<CoreParameters, "multipleOfPrecision">>>
}

const { multipleOfPrecision: _schemaPrecision, ...spectral } = SCHEMA_DEFAULTS

/** The core parameter values of Ajv and of Spectral's `schema` function (`CorePresets`). Frozen. */
export const presets: CorePresets = Object.freeze({
  ajv: Object.freeze({
    ...spectral,
    isolatedMetaSchemas: true,
    acceptBooleanRoot: true,
    duplicateIdError: true,
    unicodeRegExp: true,
    ignoreErrorMessage: true,
  }),
  spectral: Object.freeze({ ...spectral }),
})
