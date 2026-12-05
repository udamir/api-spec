// Redocly's OpenAPI 3.0 schema, components and security scheme types (Redocly CLI 2.87.0
// `packages/core/src/types/oas3.ts`, MIT, see NOTICE).

import { booleanOr, byMember, listOf, listOr, mappingValue, type NodeType } from "./document-schema-types.ts"

const AllOf = listOf("Schema", { name: "AllOf" })
const AnyOf = listOf("Schema", { name: "AnyOf" })
const OneOf = listOf("Schema", { name: "OneOf" })

// draft-00
const Schema: NodeType = {
  properties: {
    externalDocs: "ExternalDocs",
    discriminator: "Discriminator",
    title: { type: "string" },
    multipleOf: { type: "number", minimum: 0 },
    maximum: { type: "number" },
    minimum: { type: "number" },
    exclusiveMaximum: { type: "boolean" },
    exclusiveMinimum: { type: "boolean" },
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
    type: { enum: ["object", "array", "string", "number", "integer", "boolean"] },
    allOf: AllOf,
    anyOf: AnyOf,
    oneOf: OneOf,
    not: "Schema",
    properties: "SchemaProperties",
    items: listOr("Schema"),
    additionalProperties: booleanOr("Schema"),
    description: { type: "string" },
    format: { type: "string" },
    default: null,
    nullable: { type: "boolean" },
    readOnly: { type: "boolean" },
    writeOnly: { type: "boolean" },
    xml: "Xml",
    example: { isExample: true },
    deprecated: { type: "boolean" },
    "x-tags": { type: "array", items: { type: "string" } },
    "x-additionalPropertiesName": { type: "string" },
    "x-explicitMappingOnly": { type: "boolean" },
  },
  extensionsPrefix: "x-",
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

const SchemaProperties: NodeType = {
  properties: {},
  additionalProperties: "Schema",
}

const DiscriminatorMapping: NodeType = {
  properties: {},
  additionalProperties: mappingValue,
}

const Discriminator: NodeType = {
  properties: {
    propertyName: { type: "string" },
    mapping: "DiscriminatorMapping",
  },
  required: ["propertyName"],
  extensionsPrefix: "x-",
}

const Components: NodeType = {
  properties: {
    parameters: "NamedParameters",
    schemas: "NamedSchemas",
    responses: "NamedResponses",
    examples: "NamedExamples",
    requestBodies: "NamedRequestBodies",
    headers: "NamedHeaders",
    securitySchemes: "NamedSecuritySchemes",
    links: "NamedLinks",
    callbacks: "NamedCallbacks",
  },
  extensionsPrefix: "x-",
}

const ImplicitFlow: NodeType = {
  properties: {
    refreshUrl: { type: "string" },
    scopes: { type: "object", additionalProperties: { type: "string" } }, // TODO: validate scopes
    authorizationUrl: { type: "string" },
  },
  required: ["authorizationUrl", "scopes"],
  extensionsPrefix: "x-",
}

const PasswordFlow: NodeType = {
  properties: {
    refreshUrl: { type: "string" },
    scopes: { type: "object", additionalProperties: { type: "string" } }, // TODO: validate scopes
    tokenUrl: { type: "string" },
  },
  required: ["tokenUrl", "scopes"],
  extensionsPrefix: "x-",
}

const ClientCredentials: NodeType = {
  properties: {
    refreshUrl: { type: "string" },
    scopes: { type: "object", additionalProperties: { type: "string" } }, // TODO: validate scopes
    tokenUrl: { type: "string" },
  },
  required: ["tokenUrl", "scopes"],
  extensionsPrefix: "x-",
}

const AuthorizationCode: NodeType = {
  properties: {
    refreshUrl: { type: "string" },
    authorizationUrl: { type: "string" },
    scopes: { type: "object", additionalProperties: { type: "string" } }, // TODO: validate scopes
    tokenUrl: { type: "string" },
    "x-usePkce": booleanOr("XUsePkce"),
  },
  required: ["authorizationUrl", "tokenUrl", "scopes"],
  extensionsPrefix: "x-",
}

const OAuth2Flows: NodeType = {
  properties: {
    implicit: "ImplicitFlow",
    password: "PasswordFlow",
    clientCredentials: "ClientCredentials",
    authorizationCode: "AuthorizationCode",
  },
  extensionsPrefix: "x-",
}

/** The members a security scheme requires by its `type` (3.0 to 3.2). */
export const SCHEME_REQUIRED = {
  apiKey: ["type", "name", "in"],
  http: ["type", "scheme"],
  oauth2: ["type", "flows"],
  openIdConnect: ["type", "openIdConnectUrl"],
}

const SecurityScheme: NodeType = {
  properties: {
    type: { enum: ["apiKey", "http", "oauth2", "openIdConnect"] },
    description: { type: "string" },
    name: { type: "string" },
    in: { type: "string", enum: ["query", "header", "cookie"] },
    scheme: { type: "string" },
    bearerFormat: { type: "string" },
    flows: "OAuth2Flows",
    openIdConnectUrl: { type: "string" },
    "x-defaultClientId": { type: "string" },
  },
  required: byMember("type", SCHEME_REQUIRED, ["type"]),
  allowed: byMember(
    "type",
    {
      apiKey: ["type", "name", "in", "description"],
      http: ["type", "scheme", "bearerFormat", "description"],
      oauth2: ["type", "flows", "description"],
      openIdConnect: ["type", "openIdConnectUrl", "description"],
    },
    ["type", "description"],
  ),
  extensionsPrefix: "x-",
}

const XUsePkce: NodeType = {
  properties: {
    disableManualConfiguration: { type: "boolean" },
    hideClientSecretInput: { type: "boolean" },
  },
}

export const OAS3_SCHEMA_TYPES = {
  AllOf,
  AnyOf,
  OneOf,
  Schema,
  Xml,
  SchemaProperties,
  DiscriminatorMapping,
  Discriminator,
  Components,
  ImplicitFlow,
  PasswordFlow,
  ClientCredentials,
  AuthorizationCode,
  OAuth2Flows,
  SecurityScheme,
  XUsePkce,
} as const
