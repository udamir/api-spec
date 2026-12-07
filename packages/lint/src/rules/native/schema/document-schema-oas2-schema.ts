// Redocly's OpenAPI 2.0 schema, security scheme and example types (Redocly CLI 2.87.0
// `packages/core/src/types/oas2.ts`, MIT, see NOTICE).

import { booleanOr, byMember, listOf, listOr, type NodeType } from "./document-schema-types.ts"

const Schema: NodeType = {
  properties: {
    format: { type: "string" },
    title: { type: "string" },
    description: { type: "string" },
    default: null,
    multipleOf: { type: "number" },
    maximum: { type: "number" },
    minimum: { type: "number" },
    exclusiveMaximum: { type: "boolean" },
    exclusiveMinimum: { type: "boolean" },
    maxLength: { type: "number" },
    minLength: { type: "number" },
    pattern: { type: "string" },
    maxItems: { type: "number" },
    minItems: { type: "number" },
    uniqueItems: { type: "boolean" },
    maxProperties: { type: "number" },
    minProperties: { type: "number" },
    required: { type: "array", items: { type: "string" } },
    enum: { type: "array" },
    type: {
      type: "string",
      enum: ["object", "array", "string", "number", "integer", "boolean", "null", "file"],
    },
    items: listOr("Schema"),
    allOf: listOf("Schema"),
    properties: "SchemaProperties",
    additionalProperties: booleanOr("Schema"),
    discriminator: { type: "string" },
    readOnly: { type: "boolean" },
    xml: "Xml",
    externalDocs: "ExternalDocs",
    example: { isExample: true },
    "x-tags": { type: "array", items: { type: "string" } },
    "x-nullable": { type: "boolean" },
    "x-extendedDiscriminator": { type: "string" },
    "x-additionalPropertiesName": { type: "string" },
    "x-explicitMappingOnly": { type: "boolean" },
    "x-enumDescriptions": "EnumDescriptions",
  },
  extensionsPrefix: "x-",
}

const EnumDescriptions: NodeType = {
  properties: {},
  additionalProperties: { type: "string" },
}

const SchemaProperties: NodeType = {
  properties: {},
  additionalProperties: "Schema",
}

const Xml: NodeType = {
  properties: {
    name: { type: "string" },
    namespace: { type: "string" },
    prefix: { type: "string" },
    attribute: { type: "boolean" },
    wrapped: { type: "boolean" },
  },
  extensionsPrefix: "x-",
}

const Scopes: NodeType = {
  extensionsPrefix: "x-",
  properties: {},
  additionalProperties: { type: "string" },
}

const SecurityScheme: NodeType = {
  properties: {
    type: { enum: ["basic", "apiKey", "oauth2"] },
    description: { type: "string" },
    name: { type: "string" },
    in: { type: "string", enum: ["query", "header"] },
    flow: { enum: ["implicit", "password", "application", "accessCode"] },
    authorizationUrl: { type: "string" },
    tokenUrl: { type: "string" },
    scopes: "Scopes",
    "x-defaultClientId": { type: "string" },
  },
  required: byMember(
    "type",
    {
      apiKey: ["type", "name", "in"],
      oauth2: byMember(
        "flow",
        {
          implicit: ["type", "flow", "authorizationUrl", "scopes"],
          accessCode: ["type", "flow", "authorizationUrl", "tokenUrl", "scopes"],
          application: ["type", "flow", "tokenUrl", "scopes"],
          password: ["type", "flow", "tokenUrl", "scopes"],
        },
        ["type", "flow", "scopes"],
      ),
    },
    ["type"],
  ),
  allowed: byMember(
    "type",
    {
      basic: ["type", "description"],
      apiKey: ["type", "name", "in", "description"],
      oauth2: byMember(
        "flow",
        {
          implicit: ["type", "flow", "authorizationUrl", "description", "scopes"],
          accessCode: ["type", "flow", "authorizationUrl", "tokenUrl", "description", "scopes"],
          application: ["type", "flow", "tokenUrl", "description", "scopes"],
          password: ["type", "flow", "tokenUrl", "description", "scopes"],
        },
        ["type", "flow", "tokenUrl", "authorizationUrl", "description", "scopes"],
      ),
    },
    ["type", "description"],
  ),
  extensionsPrefix: "x-",
}

const SecurityRequirement: NodeType = {
  properties: {},
  additionalProperties: { type: "array", items: { type: "string" } },
}

const Example: NodeType = {
  properties: {
    value: { isExample: true },
    summary: { type: "string" },
    description: { type: "string" },
    externalValue: { type: "string" },
  },
  extensionsPrefix: "x-",
}

export const OAS2_SCHEMA_TYPES = {
  Schema,
  EnumDescriptions,
  SchemaProperties,
  Xml,
  Scopes,
  SecurityScheme,
  SecurityRequirement,
  Example,
} as const
