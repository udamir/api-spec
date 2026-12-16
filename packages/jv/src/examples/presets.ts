// The presets of the example engine: the parameter values of each engine it reproduces, resolved for a document
// version (Spectral 6.17.1's `oasExample` and AsyncAPI functions, Redocly CLI 2.87.0's example rules, aspec lint's
// native rules, a plain Ajv 8.20.0). Every value is a parameter (types.ts); nothing else in the engine names a vendor.

import type { DialectName } from "../core/types.ts"
import type {
  ExampleVersion,
  ResolvedExampleParameters,
  ResolvedItemRules,
  ResolvedWording,
  SiteKind,
} from "./types.ts"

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

type Dialect = Exclude<DialectName, "auto">
type Items = Readonly<Record<SiteKind, ResolvedItemRules | null>>

/** The kinds whose items are values of a holder: media types, parameters, headers, responses. */
export const HOLDER_KINDS: readonly SiteKind[] = ["oas:MediaType", "oas:Parameter", "oas:Header", "oas:Response"]

/** Item rules with no option on: what an override of a kind without items starts from. */
export const NO_RULES: ResolvedItemRules = Object.freeze({
  members: Object.freeze(["example", "examples", "default"] as const),
  exampleHidesExamples: false,
  examplesMap: "exampleObjects",
  arrayAsMap: false,
  valueFields: Object.freeze(["dataValue", "value"] as const),
  skipExternal: false,
  reportMissingValue: false,
  exampleRefs: "atTarget",
  exampleRefAtTarget: false,
  requireSide: false,
  withoutSchema: false,
  side: "site",
  duplicatesAtFirstIndex: false,
  erroredAtChild: false,
  skipNullOfNullable: false,
  jsonSchemaFormatsOnly: false,
})

const rules = (values: Partial<ResolvedItemRules>): ResolvedItemRules => Object.freeze({ ...NO_RULES, ...values })

const HOLDER_MEMBERS = Object.freeze(["example", "examples"] as const)

/** The JSON Schema dialect of each version's schemas (OpenAPI 2.0/3.0 draft 4, AsyncAPI draft 7, others 2020-12). */
const SPEC_DIALECTS: Readonly<Record<ExampleVersion, Dialect>> = Object.freeze({
  oas2: "draft4",
  oas3_0: "draft4",
  oas3_1: "draft2020-12",
  oas3_2: "draft2020-12",
  async2: "draft7",
  async3: "draft7",
  arazzo1: "draft2020-12",
  graphapi1: "draft2020-12",
})

const ALL_2020: Readonly<Record<ExampleVersion, Dialect>> = Object.freeze({
  oas2: "draft2020-12",
  oas3_0: "draft2020-12",
  oas3_1: "draft2020-12",
  oas3_2: "draft2020-12",
  async2: "draft2020-12",
  async3: "draft2020-12",
  arazzo1: "draft2020-12",
  graphapi1: "draft2020-12",
})

const isDraft4Version = (version: ExampleVersion): boolean => version === "oas2" || version === "oas3_0"
const isOpenApi = (version: ExampleVersion): boolean => version.startsWith("oas")

/** The schema members native items read per version: `examples` from JSON Schema 2019-09, no `example` outside OpenAPI. */
const nativeSchemaMembers = (version: ExampleVersion): ResolvedItemRules["members"] => {
  if (isDraft4Version(version)) return ["example", "default"]
  if (version === "async2" || version === "async3" || version === "arazzo1") return ["examples", "default"]
  return ["example", "examples", "default"]
}

/** aspec lint's native items. */
const nativeItems = (version: ExampleVersion): Items => {
  const media = rules({ members: HOLDER_MEMBERS, skipExternal: true })
  const oas2 = version === "oas2"
  const schema = rules({ members: nativeSchemaMembers(version), side: "none" })
  return Object.freeze({
    "oas:MediaType": media,
    "oas:Parameter": oas2 ? null : media,
    "oas:Header": oas2 ? null : media,
    "oas:Response": oas2 ? rules({ members: ["examples"], examplesMap: "values", side: "response" }) : null,
    "asyncapi:Message": rules({ side: "none", jsonSchemaFormatsOnly: true }),
    "oas:Schema": schema,
    "asyncapi:Schema": schema,
    "arazzo:Schema": schema,
    "gql:Argument": rules({ members: ["default"], side: "none" }),
    "gql:InputField": rules({ members: ["default"], side: "none" }),
  })
}

/** Spectral's `oasExample` items of media types, parameters, headers and responses (OpenAPI 2.0: the MIME map). */
const spectralHolder = (version: ExampleVersion): ResolvedItemRules =>
  version === "oas2"
    ? rules({ members: ["examples"], examplesMap: "values", arrayAsMap: true, withoutSchema: true })
    : rules({
        members: HOLDER_MEMBERS,
        exampleHidesExamples: true,
        arrayAsMap: true,
        valueFields: ["value"],
        skipExternal: true,
        reportMissingValue: true,
        exampleRefs: "inPlace",
        withoutSchema: true,
      })

/** Spectral's items: `oasExample`'s on OpenAPI kinds, its AsyncAPI message examples, the native items elsewhere. */
const spectralItems = (version: ExampleVersion): Items => {
  const holder = spectralHolder(version)
  const schemaMembers: ResolvedItemRules["members"] =
    version === "oas2" ? ["example", "x-example", "default"] : ["example", "default"]
  return Object.freeze({
    ...nativeItems(version),
    "oas:MediaType": holder,
    "oas:Parameter": holder,
    "oas:Header": holder,
    "oas:Response": holder,
    "oas:Schema": rules({ members: schemaMembers, side: "none" }),
    "asyncapi:Message": rules({ side: "none", withoutSchema: true }),
  })
}

/** Redocly's items: its media type, parameter and schema rules, the native items elsewhere. */
const redoclyItems = (version: ExampleVersion): Items => {
  const schema = rules({
    members: ["examples", "example"],
    side: "none",
    duplicatesAtFirstIndex: true,
    erroredAtChild: true,
    skipNullOfNullable: true,
  })
  return Object.freeze({
    ...nativeItems(version),
    "oas:MediaType": rules({
      members: HOLDER_MEMBERS,
      exampleHidesExamples: true,
      exampleRefAtTarget: true,
      requireSide: true,
    }),
    "oas:Parameter": rules({ members: HOLDER_MEMBERS, side: "request", exampleRefs: "skip" }),
    "oas:Schema": schema,
    "asyncapi:Schema": schema,
  })
}

const MUST_EXIST = '#{{print("property")}}must exist'

const wording = (values: ResolvedWording): ResolvedWording =>
  Object.freeze({ ...values, templates: Object.freeze({ ...values.templates }) })

const SPECTRAL_WORDING = wording({
  errors: "grouped",
  detail: "phrased",
  notes: true,
  suggestions: "closest",
  extraAtKey: false,
  decodePaths: false,
  normalize: "none",
  templates: { invalid: "{detail}", errored: "{detail}", missing: MUST_EXIST },
})

const NATIVE_MESSAGE = "{subject} does not match the schema: {detail}"

const NATIVE_WORDING = wording({
  ...SPECTRAL_WORDING,
  normalize: "oneSentence",
  templates: { invalid: NATIVE_MESSAGE, errored: NATIVE_MESSAGE, missing: "{name} is missing" },
})

const REDOCLY_WORDING = wording({
  errors: "each",
  detail: "annotated",
  notes: false,
  suggestions: "allowed",
  extraAtKey: true,
  decodePaths: true,
  normalize: "none",
  templates: {
    invalid: "Example value must conform to the schema: {detail}.",
    errored: "Example validation errored: {details}.",
    missing: "{name} is missing",
  },
})

const AJV_WORDING = wording({
  errors: "each",
  detail: "raw",
  notes: false,
  suggestions: "none",
  extraAtKey: false,
  decodePaths: false,
  normalize: "none",
  templates: { invalid: "{detail}", errored: "{detail}", missing: "{name} is missing" },
})

/** The core values every preset starts from (Spectral's resolved document). */
const CORE = {
  isolatedMetaSchemas: false,
  acceptBooleanRoot: false,
  duplicateIdError: false,
  unicodeRegExp: false,
  ignoreFormats: false,
  refSiblings: "drop",
  cycles: "cut",
  missingRefs: "ignore",
  multipleOfPrecision: undefined,
  discriminator: false,
  ignoreErrorMessage: false,
  ownPropertiesOnly: false,
  maxDepth: 640,
  readJsonSchemaDialect: false,
  closed: false,
  allErrors: false,
  refValues: "resolve",
  compileIssueAt: "value",
  forbidScopedMembers: false,
} as const

/** OpenAPI 2.0 rewrites and the `,null` message of draft-4 OpenAPI versions (Spectral's oasSchema). */
const oasSchemaValues = (version: ExampleVersion) =>
  ({ oas2: version === "oas2", nullableMessage: isDraft4Version(version) }) as const

const freeze = (parameters: ResolvedExampleParameters): ResolvedExampleParameters => Object.freeze(parameters)

/** Spectral 6.17.1: `oasExample` on OpenAPI documents (one call per site), its AsyncAPI functions elsewhere. */
const spectral = (version: ExampleVersion): ResolvedExampleParameters =>
  freeze({
    ...CORE,
    ...oasSchemaValues(version),
    metaValidation: isOpenApi(version) ? "firstPerSite" : "every",
    readJsonSchemaDialect: true,
    dialects: SPEC_DIALECTS,
    wording: SPECTRAL_WORDING,
    items: spectralItems(version),
  })

/** The JSON Schema dialects whose `$ref` takes siblings (2019-09 and later): native applies them there. */
const refSiblingsOf = (version: ExampleVersion): "drop" | "apply" =>
  SPEC_DIALECTS[version] === "draft2020-12" ? "apply" : "drop"

/** aspec lint's native rules: Spectral's verdicts (meta-schema on every call), `$ref` siblings from 2019-09 on. */
const native = (version: ExampleVersion): ResolvedExampleParameters =>
  freeze({
    ...CORE,
    ...oasSchemaValues(version),
    metaValidation: "every",
    refSiblings: refSiblingsOf(version),
    dialects: SPEC_DIALECTS,
    wording: NATIVE_WORDING,
    items: nativeItems(version),
  })

/**
 * Redocly CLI 2.87.0's example rules: its Ajv fork on a closed 2020-12 view of the bundle, `u`-flag patterns, keywords
 * next to `$ref` applied in every version, ajv-errors' `errorMessage` not a keyword.
 */
const redocly = (version: ExampleVersion): ResolvedExampleParameters =>
  freeze({
    ...CORE,
    oas2: false,
    nullableMessage: false,
    metaValidation: "off",
    unicodeRegExp: true,
    refSiblings: "apply",
    ignoreErrorMessage: true,
    cycles: "follow",
    multipleOfPrecision: 6,
    discriminator: true,
    dialects: ALL_2020,
    closed: true,
    allErrors: true,
    refValues: "literal",
    compileIssueAt: "schema",
    forbidScopedMembers: true,
    wording: REDOCLY_WORDING,
    items: redoclyItems(version),
  })

/** A plain Ajv 8.20.0 with ajv-formats on the native items: Ajv's verdicts and messages, one result per error. */
const ajv = (version: ExampleVersion): ResolvedExampleParameters =>
  freeze({
    ...CORE,
    oas2: false,
    nullableMessage: false,
    metaValidation: "first",
    isolatedMetaSchemas: true,
    acceptBooleanRoot: true,
    duplicateIdError: true,
    unicodeRegExp: true,
    refSiblings: "apply",
    cycles: "follow",
    missingRefs: "report",
    ignoreErrorMessage: true,
    dialects: SPEC_DIALECTS,
    wording: AJV_WORDING,
    items: nativeItems(version),
  })

/** The presets of the example engine, each resolved for a document version (every parameter set; frozen). */
export const presets: Readonly<Record<Semantics, (version: ExampleVersion) => ResolvedExampleParameters>> =
  Object.freeze({ spectral, redocly, native, ajv })
