// Redocly's OpenAPI 3.0 type tree (Redocly CLI 2.87.0 `packages/core/src/types/oas3.ts`, MIT, see NOTICE), without
// the descriptions and documentation links `struct` does not use.

import { OAS3_SCHEMA_TYPES } from "./document-schema-oas3-schema.ts"
import { listOf, mapOf, type NodeType } from "./document-schema-types.ts"

const responseCodeRegexp = /^[0-9][0-9Xx]{2}$/

const Root: NodeType = {
  properties: {
    openapi: { type: "string", pattern: /^3\.0\.\d(-.+)?$/ },
    info: "Info",
    servers: "ServerList",
    security: "SecurityRequirementList",
    tags: "TagList",
    externalDocs: "ExternalDocs",
    paths: "Paths",
    components: "Components",
    "x-webhooks": "WebhooksMap",
    "x-tagGroups": "TagGroups",
    "x-ignoredHeaderParameters": { type: "array", items: { type: "string" } },
  },
  required: ["openapi", "paths", "info"],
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
    tags: {
      type: "array",
      items: { type: "string" },
    },
  },
  extensionsPrefix: "x-",
}

const ExternalDocs: NodeType = {
  properties: {
    description: { type: "string" },
    url: { type: "string" },
  },
  required: ["url"],
  extensionsPrefix: "x-",
}

const Server: NodeType = {
  properties: {
    url: { type: "string" },
    description: { type: "string" },
    variables: "ServerVariablesMap",
  },
  required: ["url"],
  extensionsPrefix: "x-",
}

const ServerVariable: NodeType = {
  properties: {
    enum: {
      type: "array",
      items: { type: "string" },
    },
    default: { type: "string" },
    description: { type: "string" },
  },
  required: ["default"],
  extensionsPrefix: "x-",
}

const SecurityRequirement: NodeType = {
  properties: {},
  additionalProperties: { type: "array", items: { type: "string" } },
}

const Info: NodeType = {
  properties: {
    title: { type: "string" },
    version: { type: "string" },
    description: { type: "string" },
    termsOfService: { type: "string" },
    contact: "Contact",
    license: "License",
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

const WebhooksMap: NodeType = {
  properties: {},
  additionalProperties: () => "PathItem",
}

const PathItem: NodeType = {
  properties: {
    $ref: { type: "string" }, // TODO: verify special $ref handling for Path Item
    servers: "ServerList",
    parameters: "ParameterList",
    summary: { type: "string" },
    description: { type: "string" },

    get: "Operation",
    put: "Operation",
    post: "Operation",
    delete: "Operation",
    options: "Operation",
    head: "Operation",
    patch: "Operation",
    trace: "Operation",
    "x-query": "Operation",
  },
  extensionsPrefix: "x-",
}

const Parameter: NodeType = {
  properties: {
    name: { type: "string" },
    in: { enum: ["query", "header", "path", "cookie"] },
    description: { type: "string" },
    required: { type: "boolean" },
    deprecated: { type: "boolean" },
    allowEmptyValue: { type: "boolean" },
    style: {
      enum: ["form", "simple", "label", "matrix", "spaceDelimited", "pipeDelimited", "deepObject"],
    },
    explode: { type: "boolean" },
    allowReserved: { type: "boolean" },
    schema: "Schema",
    example: { isExample: true },
    examples: "ExamplesMap",
    content: "MediaTypesMap",
  },
  required: ["name", "in"],
  requiredOneOf: ["schema", "content"],
  extensionsPrefix: "x-",
}

const Operation: NodeType = {
  properties: {
    tags: {
      type: "array",
      items: { type: "string" },
    },
    summary: { type: "string" },
    description: { type: "string" },
    externalDocs: "ExternalDocs",
    operationId: { type: "string" },
    parameters: "ParameterList",
    security: "SecurityRequirementList",
    servers: "ServerList",
    requestBody: "RequestBody",
    responses: "Responses",
    deprecated: { type: "boolean" },
    callbacks: "CallbacksMap",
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

const RequestBody: NodeType = {
  properties: {
    description: { type: "string" },
    required: { type: "boolean" },
    content: "MediaTypesMap",
  },
  required: ["content"],
  extensionsPrefix: "x-",
}

const MediaTypesMap: NodeType = {
  properties: {},
  additionalProperties: "MediaType",
}

const MediaType: NodeType = {
  properties: {
    schema: "Schema",
    example: { isExample: true },
    examples: "ExamplesMap",
    encoding: "EncodingMap",
  },
  extensionsPrefix: "x-",
}

const Example: NodeType = {
  properties: {
    value: { resolvable: false },
    summary: { type: "string" },
    description: { type: "string" },
    externalValue: { type: "string" },
  },
  extensionsPrefix: "x-",
}

const Encoding: NodeType = {
  properties: {
    contentType: { type: "string" },
    headers: "HeadersMap",
    style: {
      enum: ["form", "simple", "label", "matrix", "spaceDelimited", "pipeDelimited", "deepObject"],
    },
    explode: { type: "boolean" },
    allowReserved: { type: "boolean" },
  },
  extensionsPrefix: "x-",
}

const EnumDescriptions: NodeType = {
  properties: {},
  additionalProperties: { type: "string" },
}

const Header: NodeType = {
  properties: {
    description: { type: "string" },
    required: { type: "boolean" },
    deprecated: { type: "boolean" },
    style: {
      enum: ["form", "simple", "label", "matrix", "spaceDelimited", "pipeDelimited", "deepObject"],
    },
    explode: { type: "boolean" },
    schema: "Schema",
    example: { isExample: true },
    examples: "ExamplesMap",
    content: "MediaTypesMap",
  },
  requiredOneOf: ["schema", "content"],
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
    headers: "HeadersMap",
    content: "MediaTypesMap",
    links: "LinksMap",
    "x-summary": { type: "string" },
  },
  required: ["description"],
  extensionsPrefix: "x-",
}

const Link: NodeType = {
  properties: {
    operationRef: { type: "string" },
    operationId: { type: "string" },
    parameters: null, // TODO: figure out how to describe/validate this
    requestBody: null, // TODO: figure out how to describe/validate this
    description: { type: "string" },
    server: "Server",
  },
  extensionsPrefix: "x-",
}

export const Oas3Types = {
  ...OAS3_SCHEMA_TYPES,
  Root,
  Tag,
  TagList: listOf("Tag"),
  TagGroups: listOf("TagGroup"),
  TagGroup,
  ExternalDocs,
  Server,
  ServerList: listOf("Server"),
  ServerVariable,
  ServerVariablesMap: mapOf("ServerVariable"),
  SecurityRequirement,
  SecurityRequirementList: listOf("SecurityRequirement"),
  Info,
  Contact,
  License,
  Paths,
  PathItem,
  Parameter,
  ParameterList: listOf("Parameter"),
  Operation,
  Callback: mapOf("PathItem", { extensionsPrefix: "x-" }),
  CallbacksMap: mapOf("Callback"),
  RequestBody,
  MediaTypesMap,
  MediaType,
  Example,
  ExamplesMap: mapOf("Example"),
  Encoding,
  EncodingMap: mapOf("Encoding"),
  EnumDescriptions,
  Header,
  HeadersMap: mapOf("Header"),
  Responses,
  Response,
  Link,
  Logo,
  LinksMap: mapOf("Link"),
  NamedSchemas: mapOf("Schema"),
  NamedResponses: mapOf("Response"),
  NamedParameters: mapOf("Parameter"),
  NamedExamples: mapOf("Example"),
  NamedRequestBodies: mapOf("RequestBody"),
  NamedHeaders: mapOf("Header"),
  NamedSecuritySchemes: mapOf("SecurityScheme"),
  NamedLinks: mapOf("Link"),
  NamedCallbacks: mapOf("Callback"),
  XCodeSample,
  XCodeSampleList: listOf("XCodeSample"),
  WebhooksMap,
} as const
