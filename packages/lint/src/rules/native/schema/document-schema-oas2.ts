// Redocly's OpenAPI 2.0 type tree (Redocly CLI 2.87.0 `packages/core/src/types/oas2.ts`, MIT, see NOTICE).

import { getProp } from "../../../core/index.ts"
import { OAS2_SCHEMA_TYPES } from "./document-schema-oas2-schema.ts"
import { byMember, listOf, mapOf, type NodeType } from "./document-schema-types.ts"

const responseCodeRegexp = /^[0-9][0-9Xx]{2}$/

/** Parameter items and headers: `items` when the type is `array`. */
const ITEMS_REQUIRED = byMember("type", { array: ["type", "items"] }, ["type"])

const Root: NodeType = {
  properties: {
    swagger: { type: "string" },
    info: "Info",
    host: { type: "string" },
    basePath: { type: "string" },
    schemes: { type: "array", items: { type: "string" } },
    consumes: { type: "array", items: { type: "string" } },
    produces: { type: "array", items: { type: "string" } },
    paths: "Paths",
    definitions: "NamedSchemas",
    parameters: "NamedParameters",
    responses: "NamedResponses",
    securityDefinitions: "NamedSecuritySchemes",
    security: "SecurityRequirementList",
    tags: "TagList",
    externalDocs: "ExternalDocs",
    "x-servers": "XServerList",
    "x-tagGroups": "TagGroups",
    "x-ignoredHeaderParameters": { type: "array", items: { type: "string" } },
  },
  required: ["swagger", "paths", "info"],
  extensionsPrefix: "x-",
}

const Info: NodeType = {
  properties: {
    title: { type: "string" },
    description: { type: "string" },
    termsOfService: { type: "string" },
    contact: "Contact",
    license: "License",
    version: { type: "string" },
    "x-logo": "Logo",
  },
  required: ["title", "version"],
  extensionsPrefix: "x-",
}

const Logo: NodeType = {
  properties: {
    url: { type: "string" },
    altText: { type: "string" },
    backgroundColor: { type: "string" },
    href: { type: "string" },
  },
}

const Contact: NodeType = {
  properties: {
    name: { type: "string" },
    url: { type: "string" },
    email: { type: "string" },
  },
  extensionsPrefix: "x-",
}

const License: NodeType = {
  properties: {
    name: { type: "string" },
    url: { type: "string" },
  },
  required: ["name"],
  extensionsPrefix: "x-",
}

const Paths: NodeType = {
  extensionsPrefix: "x-",
  properties: {},
  additionalProperties: (_value, key) => (key.startsWith("/") ? "PathItem" : undefined),
}

const PathItem: NodeType = {
  properties: {
    $ref: { type: "string" }, // TODO: verify special $ref handling for Path Item
    parameters: "ParameterList",

    get: "Operation",
    put: "Operation",
    post: "Operation",
    delete: "Operation",
    options: "Operation",
    head: "Operation",
    patch: "Operation",
  },
  extensionsPrefix: "x-",
}

const Operation: NodeType = {
  properties: {
    tags: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
    description: { type: "string" },
    externalDocs: "ExternalDocs",
    operationId: { type: "string" },
    consumes: { type: "array", items: { type: "string" } },
    produces: { type: "array", items: { type: "string" } },
    parameters: "ParameterList",
    responses: "Responses",
    schemes: { type: "array", items: { type: "string" } },
    deprecated: { type: "boolean" },
    security: "SecurityRequirementList",
    "x-codeSamples": "XCodeSampleList",
    "x-code-samples": "XCodeSampleList", // deprecated
    "x-hideTryItPanel": { type: "boolean" },
  },
  required: ["responses"],
  extensionsPrefix: "x-",
}

const XCodeSample: NodeType = {
  properties: {
    lang: { type: "string" },
    label: { type: "string" },
    source: { type: "string" },
  },
}

const XServer: NodeType = {
  properties: {
    url: { type: "string" },
    description: { type: "string" },
  },
  required: ["url"],
}

const ExternalDocs: NodeType = {
  properties: {
    description: { type: "string" },
    url: { type: "string" },
  },
  required: ["url"],
  extensionsPrefix: "x-",
}

const Parameter: NodeType = {
  properties: {
    name: { type: "string" },
    in: { type: "string", enum: ["query", "header", "path", "formData", "body"] },
    description: { type: "string" },
    required: { type: "boolean" },
    schema: "Schema",
    type: { type: "string", enum: ["string", "number", "integer", "boolean", "array", "file"] },
    format: { type: "string" },
    allowEmptyValue: { type: "boolean" },
    items: "ParameterItems",
    collectionFormat: { type: "string", enum: ["csv", "ssv", "tsv", "pipes", "multi"] },
    default: null,
    maximum: { type: "integer" },
    exclusiveMaximum: { type: "boolean" },
    minimum: { type: "integer" },
    exclusiveMinimum: { type: "boolean" },
    maxLength: { type: "integer" },
    minLength: { type: "integer" },
    pattern: { type: "string" },
    maxItems: { type: "integer" },
    minItems: { type: "integer" },
    uniqueItems: { type: "boolean" },
    enum: { type: "array" },
    multipleOf: { type: "number" },
    "x-example": {}, // any
    "x-examples": "ExamplesMap",
  },
  required: (value) => {
    const location = getProp(value, "in")
    if (!location) return ["name", "in"]
    if (location === "body") return ["name", "in", "schema"]
    return getProp(value, "type") === "array" ? ["name", "in", "type", "items"] : ["name", "in", "type"]
  },
  extensionsPrefix: "x-",
}

const ParameterItems: NodeType = {
  properties: {
    type: { type: "string", enum: ["string", "number", "integer", "boolean", "array"] },
    format: { type: "string" },
    items: "ParameterItems",
    collectionFormat: { type: "string", enum: ["csv", "ssv", "tsv", "pipes", "multi"] },
    default: null,
    maximum: { type: "integer" },
    exclusiveMaximum: { type: "boolean" },
    minimum: { type: "integer" },
    exclusiveMinimum: { type: "boolean" },
    maxLength: { type: "integer" },
    minLength: { type: "integer" },
    pattern: { type: "string" },
    maxItems: { type: "integer" },
    minItems: { type: "integer" },
    uniqueItems: { type: "boolean" },
    enum: { type: "array" },
    multipleOf: { type: "number" },
  },
  required: ITEMS_REQUIRED,
  extensionsPrefix: "x-",
}

const Responses: NodeType = {
  extensionsPrefix: "x-",
  properties: { default: "Response" },
  additionalProperties: (_value, key) => (responseCodeRegexp.test(key) ? "Response" : undefined),
}

const Response: NodeType = {
  properties: {
    description: { type: "string" },
    schema: "Schema",
    headers: mapOf("Header"),
    examples: "Examples",
    "x-summary": { type: "string" },
  },
  required: ["description"],
  extensionsPrefix: "x-",
}

const Examples: NodeType = {
  properties: {},
  additionalProperties: { isExample: true },
}

const Header: NodeType = {
  properties: {
    description: { type: "string" },
    type: { type: "string", enum: ["string", "number", "integer", "boolean", "array"] },
    format: { type: "string" },
    items: "ParameterItems",
    collectionFormat: { type: "string", enum: ["csv", "ssv", "tsv", "pipes", "multi"] },
    default: null,
    maximum: { type: "integer" },
    exclusiveMaximum: { type: "boolean" },
    minimum: { type: "integer" },
    exclusiveMinimum: { type: "boolean" },
    maxLength: { type: "integer" },
    minLength: { type: "integer" },
    pattern: { type: "string" },
    maxItems: { type: "integer" },
    minItems: { type: "integer" },
    uniqueItems: { type: "boolean" },
    enum: { type: "array" },
    multipleOf: { type: "number" },
  },
  required: ITEMS_REQUIRED,
  extensionsPrefix: "x-",
}

const Tag: NodeType = {
  properties: {
    name: { type: "string" },
    description: { type: "string" },
    externalDocs: "ExternalDocs",
    "x-traitTag": { type: "boolean" },
    "x-displayName": { type: "string" },
  },
  required: ["name"],
  extensionsPrefix: "x-",
}

const TagGroup: NodeType = {
  properties: {
    name: { type: "string" },
    tags: { type: "array", items: { type: "string" } },
  },
}

export const Oas2Types = {
  ...OAS2_SCHEMA_TYPES,
  Root,
  Tag,
  TagList: listOf("Tag"),
  TagGroups: listOf("TagGroup"),
  TagGroup,
  ExternalDocs,
  ExamplesMap: mapOf("Example"),
  SecurityRequirementList: listOf("SecurityRequirement"),
  Info,
  Contact,
  License,
  Logo,
  Paths,
  PathItem,
  Parameter,
  ParameterItems,
  ParameterList: listOf("Parameter"),
  Operation,
  Examples,
  Header,
  Responses,
  Response,
  NamedSchemas: mapOf("Schema"),
  NamedResponses: mapOf("Response"),
  NamedParameters: mapOf("Parameter"),
  NamedSecuritySchemes: mapOf("SecurityScheme"),
  XCodeSample,
  XCodeSampleList: listOf("XCodeSample"),
  XServerList: listOf("XServer"),
  XServer,
} as const
