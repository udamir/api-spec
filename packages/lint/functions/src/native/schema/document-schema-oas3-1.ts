// Redocly's OpenAPI 3.1 type tree (Redocly CLI 2.87.0 `packages/core/src/types/oas3_1.ts`, MIT, see NOTICE).

import { jsonTypes } from "./document-schema-draft7.ts"
import { Oas3Types } from "./document-schema-oas3.ts"
import { SCHEME_REQUIRED } from "./document-schema-oas3-schema.ts"
import { booleanOr, byMember, listOf, mapOf, type NodeType } from "./document-schema-types.ts"

const Root: NodeType = {
  properties: {
    openapi: { type: "string", pattern: /^3\.1\.\d+(-.+)?$/ },
    info: "Info",
    servers: "ServerList",
    security: "SecurityRequirementList",
    tags: "TagList",
    externalDocs: "ExternalDocs",
    paths: "Paths",
    webhooks: "WebhooksMap",
    components: "Components",
    jsonSchemaDialect: { type: "string" },
  },
  required: ["openapi", "info"],
  requiredOneOf: ["paths", "components", "webhooks"],
  extensionsPrefix: "x-",
}

const License: NodeType = {
  ...Oas3Types.License,
  properties: {
    ...Oas3Types.License.properties,
    identifier: { type: "string" },
  },
}

const Info: NodeType = {
  ...Oas3Types.Info,
  properties: {
    ...Oas3Types.Info.properties,
    summary: { type: "string" },
  },
}

const Components: NodeType = {
  ...Oas3Types.Components,
  properties: {
    ...Oas3Types.Components.properties,
    pathItems: "NamedPathItems",
  },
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
  extensionsPrefix: "x-",
}

// draft-2020-12
const Schema: NodeType = {
  properties: {
    $id: { type: "string" },
    $anchor: { type: "string" },
    id: { type: "string" },
    $schema: { type: "string" },
    definitions: "NamedSchemas",
    $defs: "NamedSchemas",
    $vocabulary: { type: "string" },
    externalDocs: "ExternalDocs",
    discriminator: "Discriminator",
    title: { type: "string" },
    multipleOf: { type: "number", minimum: 0 },
    maximum: { type: "number" },
    minimum: { type: "number" },
    exclusiveMaximum: { type: "number" },
    exclusiveMinimum: { type: "number" },
    maxLength: { type: "integer", minimum: 0 },
    minLength: { type: "integer", minimum: 0 },
    pattern: { type: "string" },
    maxItems: { type: "integer", minimum: 0 },
    minItems: { type: "integer", minimum: 0 },
    uniqueItems: { type: "boolean" },
    maxProperties: { type: "integer", minimum: 0 },
    minProperties: { type: "integer", minimum: 0 },
    required: { type: "array", items: { type: "string" } },
    enum: { type: "array" },
    type: jsonTypes,
    allOf: listOf("Schema", { name: "AllOf" }),
    anyOf: listOf("Schema", { name: "AnyOf" }),
    oneOf: listOf("Schema", { name: "OneOf" }),
    not: "Schema",
    if: "Schema",
    // oxlint-disable-next-line unicorn/no-thenable -- the JSON Schema keyword
    then: "Schema",
    else: "Schema",
    dependentSchemas: mapOf("Schema"),
    dependentRequired: "DependentRequired",
    prefixItems: listOf("Schema"),
    contains: "Schema",
    minContains: { type: "integer", minimum: 0 },
    maxContains: { type: "integer", minimum: 0 },
    patternProperties: "PatternProperties",
    propertyNames: "Schema",
    unevaluatedItems: booleanOr("Schema"),
    unevaluatedProperties: booleanOr("Schema"),
    summary: { type: "string" },
    properties: "SchemaProperties",
    items: booleanOr("Schema"),
    additionalProperties: booleanOr("Schema"),
    description: { type: "string" },
    format: { type: "string" },
    contentEncoding: { type: "string" },
    contentMediaType: { type: "string" },
    contentSchema: "Schema",
    default: null,
    readOnly: { type: "boolean" },
    writeOnly: { type: "boolean" },
    xml: "Xml",
    examples: { type: "array" },
    example: { isExample: true },
    deprecated: { type: "boolean" },
    const: null,
    $comment: { type: "string" },
    "x-tags": { type: "array", items: { type: "string" } },
    $dynamicAnchor: { type: "string" },
    $dynamicRef: { type: "string" },
  },
  extensionsPrefix: "x-",
}

const SchemaProperties: NodeType = {
  properties: {},
  additionalProperties: booleanOr("Schema"),
}

const SecurityScheme: NodeType = {
  properties: {
    type: { enum: ["apiKey", "http", "oauth2", "openIdConnect", "mutualTLS"] },
    description: { type: "string" },
    name: { type: "string" },
    in: { type: "string", enum: ["query", "header", "cookie"] },
    scheme: { type: "string" },
    bearerFormat: { type: "string" },
    flows: "OAuth2Flows",
    openIdConnectUrl: { type: "string" },
  },
  required: byMember("type", SCHEME_REQUIRED, ["type"]),
  allowed: byMember(
    "type",
    {
      apiKey: ["type", "name", "in", "description"],
      http: ["type", "scheme", "bearerFormat", "description"],
      oauth2: byMember(
        "flows",
        {
          implicit: ["type", "flows", "authorizationUrl", "refreshUrl", "description", "scopes"],
          password: ["type", "flows", "tokenUrl", "refreshUrl", "description", "scopes"],
          clientCredentials: ["type", "flows", "tokenUrl", "refreshUrl", "description", "scopes"],
          authorizationCode: ["type", "flows", "authorizationUrl", "refreshUrl", "tokenUrl", "description", "scopes"],
        },
        ["type", "flows", "authorizationUrl", "refreshUrl", "tokenUrl", "description", "scopes"],
      ),
      openIdConnect: ["type", "openIdConnectUrl", "description"],
      mutualTLS: ["type", "description"],
    },
    ["type", "description"],
  ),
  extensionsPrefix: "x-",
}

const DependentRequired: NodeType = {
  properties: {},
  additionalProperties: { type: "array", items: { type: "string" } },
}

export const Oas3_1Types = {
  ...Oas3Types,
  Info,
  Root,
  Schema,
  SchemaProperties,
  PatternProperties: SchemaProperties,
  License,
  Components,
  NamedPathItems: mapOf("PathItem"),
  SecurityScheme,
  Operation,
  DependentRequired,
} as const
