// The words of declarative rules (design 04 §4.2): canonical and format kinds, canonical properties, format and family
// names, the assertion keywords and their classes. The loader's JSON Schema of `aspec-lint.yaml` and the compiler share
// these lists, so a word is defined once.

import type { Format, FormatFamily } from "../../core/index.ts"
import { aas2, aas3, arazzo1, graphapi, oas2, oas3, oas3_0, oas3_1, oas3_2, protoapi } from "../../model/index.ts"
import { CASINGS as NAMING_CASINGS } from "../../native/shared/naming/index.ts"

/** Canonical kinds of `src/model` (04 §4.1). */
export const CANONICAL_KINDS = [
  "Api",
  "Service",
  "Operation",
  "Input",
  "Output",
  "Type",
  "Field",
  "Enum",
  "EnumValue",
  "Server",
  "SecurityScheme",
  "Example",
] as const

const OAS_KINDS = [
  "Document",
  "Info",
  "Contact",
  "License",
  "Tag",
  "ExternalDocs",
  "Paths",
  "PathItem",
  "Operation",
  "Parameter",
  "Items",
  "Responses",
  "Response",
  "Header",
  "Schema",
  "XML",
  "SecurityScheme",
  "OAuthFlows",
  "OAuthFlow",
  "SecurityRequirement",
  "ExampleValue",
  "DefaultValue",
  "EnumValue",
  "Reference",
  "Server",
  "ServerVariable",
  "RequestBody",
  "MediaType",
  "Encoding",
  "Example",
  "Link",
  "Callback",
  "Components",
  "Discriminator",
]

const ASYNCAPI_KINDS = [
  "Document",
  "Info",
  "Contact",
  "License",
  "Tag",
  "ExternalDocs",
  "Server",
  "ServerVariable",
  "Channel",
  "Operation",
  "OperationTrait",
  "Message",
  "MessageTrait",
  "MessageExample",
  "Parameter",
  "CorrelationId",
  "Schema",
  "Bindings",
  "SecurityScheme",
  "SecurityRequirement",
  "OAuthFlows",
  "OAuthFlow",
  "Components",
  "Reply",
  "ReplyAddress",
  "ExampleValue",
  "DefaultValue",
  "EnumValue",
  "Reference",
]

const PROTO_KINDS = [
  "Document",
  "File",
  "Service",
  "Method",
  "Request",
  "Response",
  "Message",
  "Field",
  "Oneof",
  "Enum",
  "EnumValue",
  "Extension",
]

const ARAZZO_KINDS = [
  "Document",
  "Info",
  "SourceDescription",
  "Workflow",
  "Step",
  "Parameter",
  "SuccessAction",
  "FailureAction",
  "Components",
  "Criterion",
  "RequestBody",
  "Replacement",
  "ReusableObject",
  "ActionParameter",
  "Selector",
  "Schema",
  "ExternalDocs",
  "ExampleValue",
  "DefaultValue",
  "EnumValue",
  "Reference",
]

const GRAPHAPI_KINDS = [
  "Document",
  "Object",
  "Interface",
  "Union",
  "Enum",
  "EnumValue",
  "InputObject",
  "InputField",
  "Scalar",
  "Field",
  "Argument",
  "Directive",
  "Operation",
]

/**
 * Format kinds of the kind trees (`oas:Operation`, `asyncapi:Message`, `arazzo:Step`, `proto:Method`, `gql:Field`). The
 * Arazzo and GraphAPI kinds exist on the tree engine only (the model has no GraphAPI kinds).
 */
export const FORMAT_KINDS: readonly string[] = [
  ...OAS_KINDS.map((kind) => `oas:${kind}`),
  ...ASYNCAPI_KINDS.map((kind) => `asyncapi:${kind}`),
  ...ARAZZO_KINDS.map((kind) => `arazzo:${kind}`),
  ...PROTO_KINDS.map((kind) => `proto:${kind}`),
  ...GRAPHAPI_KINDS.map((kind) => `gql:${kind}`),
]

/** The API types of path targets (`paths` keys) of declarative rules. */
export const PATH_FAMILIES = ["openapi", "asyncapi", "arazzo", "protoapi", "graphapi"] as const

/** Canonical properties (04 §4.1, model README "Canonical properties"). */
export const CANONICAL_PROPERTIES = [
  "name",
  "description",
  "deprecated",
  "required",
  "type",
  "rawType",
  "version",
  "path",
  "method",
  "direction",
  "streaming",
] as const

export type CanonicalProperty = (typeof CANONICAL_PROPERTIES)[number]

/** Family names a rule or a check can be limited to. */
export const FAMILIES: Readonly<Record<string, FormatFamily>> = {
  openapi: "openapi",
  asyncapi: "asyncapi",
  arazzo: "arazzo",
  protoapi: "protoapi",
  graphapi: "graphapi",
}

/**
 * Version names a rule or a check can be limited to: the catalog's versions (the `version` of the kind trees), each
 * with the detected format it stands for.
 */
export const FORMATS: Readonly<Record<string, Format>> = {
  oas2,
  oas3_0,
  oas3_1,
  oas3_2,
  async2: aas2,
  async3: aas3,
  arazzo1,
  protoapi,
  graphapi,
}

/** The formats a family name stands for in a rule's `formats` (every version of the family). */
export const FAMILY_FORMATS: Readonly<Record<string, readonly Format[]>> = {
  openapi: [oas2, oas3],
  asyncapi: [aas2, aas3],
  arazzo: [arazzo1],
  protoapi: [protoapi],
  graphapi: [graphapi],
}

/** Every name `formats` accepts: the API types, then the versions, each once. */
export const FORMAT_NAMES: readonly string[] = [...new Set([...Object.keys(FAMILIES), ...Object.keys(FORMATS)])]

/** The error of a name `formats` does not know (other tools' format names are converted by `aspec lint convert`). */
export const unknownFormat = (name: unknown): string =>
  `unknown format ${JSON.stringify(name)}: formats are ${FORMAT_NAMES.join(", ")} (other tools' format names are converted by "aspec lint convert")`

/** Case styles of the `casing` assertion (those of `src/native/shared/naming`). */
export const CASINGS = NAMING_CASINGS

/** Formats of the `format` assertion, as `@api-spec/jv` checks JSON Schema's `format` keyword. */
export const STRING_FORMATS = [
  "date",
  "time",
  "date-time",
  "iso-time",
  "iso-date-time",
  "duration",
  "uri",
  "uri-reference",
  "uri-template",
  "url",
  "email",
  "hostname",
  "ipv4",
  "ipv6",
  "regex",
  "uuid",
  "json-pointer",
  "json-pointer-uri-fragment",
  "relative-json-pointer",
  "byte",
  "int32",
  "int64",
  "float",
  "double",
] as const

/** Scopes of the `unique` assertion with a word for the message; any other kind or label is a scope too. */
export const UNIQUE_SCOPES = ["Api", "Service", "Type"] as const

/** Values of the `references` assertion. */
export const REFERENCE_STATES = ["used", "unused", "resolvable"] as const

/**
 * Assertions that decide about an absent subject themselves (`defined`, `truthy`, …). Every other assertion passes on
 * an absent subject: presence is required only through a presence assertion such as `defined: true`.
 */
export const PRESENCE_ASSERTIONS = ["defined", "undefined", "truthy", "falsy", "nonEmpty"] as const

/** Assertions on the places a path pattern matches; `count` decides about an absent subject (no places). */
export const PLACE_ASSERTIONS = ["count"] as const

/** Assertions on the members of an object subject. */
export const MEMBER_ASSERTIONS = ["or", "xor", "requireAll", "mutuallyExclusive", "mutuallyRequired"] as const

/** Assertions on the subject's value. */
export const VALUE_ASSERTIONS = [
  "pattern",
  "notPattern",
  "casing",
  "enum",
  "const",
  "disallowed",
  "minLength",
  "maxLength",
  "length",
  "format",
  "schema",
  "contains",
  "sortOrder",
  "ref",
  "references",
  "unique",
  "definedAt",
] as const

export type AssertionKeyword =
  | (typeof PRESENCE_ASSERTIONS)[number]
  | (typeof PLACE_ASSERTIONS)[number]
  | (typeof MEMBER_ASSERTIONS)[number]
  | (typeof VALUE_ASSERTIONS)[number]

/** Every assertion keyword, in the order a `then` item applies them. */
export const ASSERTIONS: readonly AssertionKeyword[] = [
  ...PRESENCE_ASSERTIONS,
  ...PLACE_ASSERTIONS,
  ...MEMBER_ASSERTIONS,
  ...VALUE_ASSERTIONS,
]

/** Keys of a check that select or qualify its subject rather than assert. */
export const SUBJECT_KEYS = ["property", "field", "keys", "formats", "message", "not"] as const
