// The engine parameters of the validators: every behaviour in which JSON Schema validation engines differ, as one
// plain object. A preset is a named set of these values; each
// validator resolves them once, when it is created, and picks its strategies from them.

import type { DialectName } from "./core/types.ts"

/**
 * When a schema is checked against its meta-schema:
 * - `off`: never (example rules that skip the check, a `DocumentValidator` given an overlay);
 * - `first`: on the first check of a schema object only (the compiled schema is cached by object, so the schema is
 *   validated once);
 * - `every`: on every check (aspec lint's native rules, examples of OpenAPI 2.0).
 */
export type MetaValidation = "off" | "first" | "every"

/**
 * The parameters both validators (`SchemaValidator`, `DocumentValidator`) read. Each is a behaviour in which
 * validation engines differ; the presets hold named sets of values. Unless a member says otherwise, the default is the
 * validator's default (`SCHEMA_DEFAULTS`, `DOCUMENT_DEFAULTS`), and a boolean's default is `false`.
 */
export interface CoreParameters {
  /**
   * Dialect of a standalone schema when the check names none (`dialect` absent or `auto`) and its `$schema` names no
   * JSON Schema draft (default `draft7`; `draft2020-12` makes the latest draft the default). Standalone schemas
   * only: a `DocumentValidator` takes its `dialect` option.
   */
  readonly defaultDialect?: Exclude<DialectName, "auto">
  /**
   * Each dialect knows only its own meta-schema: a draft-07 check of a schema whose `$schema` names draft-06 or
   * draft-04 fails with `no schema with key or ref "…"`. Default `false`: the draft-07
   * dialect also knows draft-06 and checks a schema declaring draft-04 with the draft-04 meta-schema.
   */
  readonly isolatedMetaSchemas?: boolean
  /** When a schema is checked against its meta-schema (default: `first` for standalone schemas, `every` for documents). */
  readonly metaValidation?: MetaValidation
  /**
   * A boolean standalone schema (`true`, `false`) compiles; another non-object schema fails with `schema must be
   * object or boolean`. Default `false`: every non-object schema fails with the message of a schema cache keyed by
   * object, `Invalid value used as weak map key`. Standalone schemas only (public so that either behaviour can be
   * chosen).
   */
  readonly acceptBooleanRoot?: boolean
  /**
   * A second, different standalone schema object with the `$id` of one checked before fails on its first check with
   * `schema with key or id "…" already exists` (later checks of that object validate, as the cache then has it).
   * Default `false`: the schema registered under that `$id` is looked up before compiling, so the first schema is
   * silently reused. Standalone schemas only (public so that either behaviour can be chosen).
   */
  readonly duplicateIdError?: boolean
  /** `pattern` and `patternProperties` compile with the `u` flag. */
  readonly unicodeRegExp?: boolean
  /** The `format` keyword and the `formatMaximum`/`formatMinimum` keywords (`format*imum`) are not checked. */
  readonly ignoreFormats?: boolean
  /**
   * `$ref` with other keywords next to it:
   * - `apply`: the keywords apply with the reference and error schema paths go across references (the `$ref` string
   *   and the target's keywords; JSON Schema 2019-09 and later, OpenAPI 3.1 and later);
   * - `drop`: the keywords are ignored, as in a resolved document tree (draft-07 and older, OpenAPI 2.0 and 3.0).
   *
   * Default: `apply` for standalone schemas, `drop` for documents.
   */
  readonly refSiblings?: "drop" | "apply"
  /**
   * References on cycles: `cut` leaves them as `{ $ref }` (a schema that reaches one does not compile), or `follow`
   * follows them within one schema document. Default: `cut` for documents, `follow` for standalone
   * schemas.
   */
  readonly cycles?: "cut" | "follow"
  /**
   * A schema that does not compile because a reference is missing (or cut): `report` gives the missing-reference
   * message as a result, `ignore` gives no result. Default: `report` for standalone schemas, `ignore`
   * for documents. Read where results are made (`results`, the example engine); `check` returns the raw outcome.
   */
  readonly missingRefs?: "report" | "ignore"
  /** `multipleOf` holds when the quotient is within `1e-<digits>` of an integer (`undefined`: an integer quotient). */
  readonly multipleOfPrecision?: number | undefined
  /**
   * The `discriminator` keyword is applied: the tag selects the `oneOf` (else `anyOf`) branch by `mapping` or by its
   * tag property's `const`/`enum`; a `discriminator` that cannot be compiled is a compile issue
   * with its own message.
   */
  readonly discriminator?: boolean
  /** OpenAPI 2.0 schemas: `x-nullable: true` means `nullable: true` and a boolean `required` is ignored. */
  readonly oas2?: boolean
  /** OpenAPI 2.0/3.0: type errors of `nullable: true` schemas end with `,null` (the message lists `null` too). */
  readonly nullableMessage?: boolean
  /** `errorMessage` is not a keyword (ignored like any unknown keyword): its custom messages are not reported. */
  readonly ignoreErrorMessage?: boolean
  /**
   * Members of the validated data are read as own members only: `required: ["toString"]` fails on `{}`. Default
   * `false`: members are read as `data[name]`, inherited members included.
   */
  readonly ownPropertiesOnly?: boolean
  /**
   * Nesting of `validate` calls at which validation stops with "Maximum call stack size exceeded" (default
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

/** The defaults of a standalone validator (`SchemaValidator`): one inline schema, compiled and cached by object. */
export const SCHEMA_DEFAULTS: Core = {
  ...BASE,
  metaValidation: "first",
  refSiblings: "apply",
  cycles: "follow",
  missingRefs: "report",
}

/** The defaults of a document validator (`DocumentValidator`): schemas of a resolved document (cycles cut). */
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
