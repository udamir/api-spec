// The words of declarative rules (design 04 §4.2): canonical and format kinds, canonical properties, format and family
// names, the assertion keywords and their classes. The loader's JSON Schema of `fast-lint.yaml` and the compiler share
// these lists, so a word is defined once.

import type { Format, FormatFamily } from "@api-spec/lint-core"
import {
  aas2,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3,
  aas3_0,
  aas3_1,
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  graphapi,
  oas3_2,
  protoapi,
} from "@api-spec/lint-model"

/** Canonical kinds of `@api-spec/lint-model` (04 §4.1). */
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

/** Family names a rule or a `then` item can be limited to. */
export const FAMILIES: Readonly<Record<string, FormatFamily>> = {
  openapi: "openapi",
  asyncapi: "asyncapi",
  protoapi: "protoapi",
  graphapi: "graphapi",
}

/** Spectral's format names (`@stoplight/spectral-formats`), `protoapi` and `graphapi`. */
export const FORMATS: Readonly<Record<string, Format>> = {
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
  aas2,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3,
  aas3_0,
  aas3_1,
  protoapi,
  graphapi,
}

/** The formats a family name stands for in a rule's `formats` (the major formats match every version). */
export const FAMILY_FORMATS: Readonly<Record<string, readonly Format[]>> = {
  openapi: [oas2, oas3],
  asyncapi: [aas2, aas3],
  protoapi: [protoapi],
  graphapi: [graphapi],
}

/** Casings of Spectral's `casing` function. */
export const CASINGS = ["flat", "camel", "pascal", "kebab", "cobol", "snake", "macro"] as const

/** String formats of the `format` assertion (ajv-formats "full", as `@api-spec/jv` checks them). */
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
 * Assertions that decide about an absent subject themselves (`defined`, `truthy`, …). The others are skipped on an
 * absent subject (D-69): presence is required only through a presence assertion such as `defined: true`.
 */
export const PRESENCE_ASSERTIONS = ["defined", "undefined", "truthy", "falsy", "nonEmpty"] as const

/** Assertions on the places a path pattern matches; `count` decides about an absent subject (no places). */
export const PLACE_ASSERTIONS = ["count"] as const

/** Assertions on the members of an object subject (Spectral's `or`/`xor`, Redocly's key assertions). */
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
export const SUBJECT_KEYS = ["property", "field", "keys", "key", "formats", "optional", "message", "not"] as const
