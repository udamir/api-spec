// Redocly's AsyncAPI 2 type tree (Redocly CLI 2.87.0 `packages/core/src/types/asyncapi2.ts`, MIT, see NOTICE).

import { AsyncApiBindings } from "./document-schema-bindings.ts"
import { byMember, listOf, mapOf, type NodeType } from "./document-schema-types.ts"
import {
  Dependencies,
  Discriminator,
  DiscriminatorMapping,
  Schema,
  SchemaProperties,
} from "./document-schema-draft7.ts"

/** The members an AsyncAPI security scheme requires by its `type`. */
export const ASYNC_SCHEME_REQUIRED = {
  apiKey: ["type", "in"],
  httpApiKey: ["type", "name", "in"],
  http: ["type", "scheme"],
  oauth2: ["type", "flows"],
  openIdConnect: ["type", "openIdConnectUrl"],
}

const Root: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    asyncapi: null, // TODO: validate semver format and supported version
    info: "Info",
    id: { type: "string" },
    servers: "ServerMap",
    channels: "ChannelMap",
    components: "Components",
    tags: "TagList",
    externalDocs: "ExternalDocs",
    defaultContentType: { type: "string" },
  },
  required: ["asyncapi", "channels", "info"],
}

const Channel: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    description: { type: "string" },
    subscribe: "Operation",
    publish: "Operation",
    parameters: "ParametersMap",
    bindings: "ChannelBindings",
    servers: {
      type: "array",
      items: { type: "string" },
    },
  },
}

const ChannelMap: NodeType = {
  properties: {},
  additionalProperties: "Channel",
}

export const Tag: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    name: { type: "string" },
    description: { type: "string" },
    externalDocs: "ExternalDocs",
  },
  required: ["name"],
}

export const ExternalDocs: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    description: { type: "string" },
    url: { type: "string" },
  },
  required: ["url"],
}

const SecurityRequirement: NodeType = {
  properties: {},
  additionalProperties: { type: "array", items: { type: "string" } },
}

const Server: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    url: { type: "string" },
    protocol: { type: "string" },
    protocolVersion: { type: "string" },
    description: { type: "string" },
    variables: "ServerVariablesMap",
    security: "SecurityRequirementList",
    bindings: "ServerBindings",
    tags: "TagList",
  },
  required: ["url", "protocol"],
}

export const ServerMap: NodeType = {
  properties: {},
  additionalProperties: (_value: unknown, key: string) =>
    // eslint-disable-next-line no-useless-escape
    key.match(/^[A-Za-z0-9_\-]+$/) ? "Server" : undefined,
}

export const ServerVariable: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    enum: {
      type: "array",
      items: { type: "string" },
    },
    default: { type: "string" },
    description: { type: "string" },
    examples: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: [],
}

const Info: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    title: { type: "string" },
    version: { type: "string" },
    description: { type: "string" },
    termsOfService: { type: "string" },
    contact: "Contact",
    license: "License",
  },
  required: ["title", "version"],
}

export const Contact: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    name: { type: "string" },
    url: { type: "string" },
    email: { type: "string" },
  },
}

export const License: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    name: { type: "string" },
    url: { type: "string" },
  },
  required: ["name"],
}

const Parameter: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    description: { type: "string" },
    schema: "Schema",
    location: { type: "string" },
  },
}

export const CorrelationId: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    description: { type: "string" },
    location: { type: "string" },
  },
  required: ["location"],
}

const Message: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    messageId: { type: "string" },
    headers: "Schema",
    payload: "Schema", // TODO: strictly this does not cover all cases
    correlationId: "CorrelationId",

    schemaFormat: { type: "string" }, // TODO: support official list of schema formats and custom values
    contentType: { type: "string" },
    name: { type: "string" },
    title: { type: "string" },
    summary: { type: "string" },
    description: { type: "string" },
    tags: "TagList",
    externalDocs: "ExternalDocs",
    bindings: "MessageBindings",
    examples: "MessageExampleList",
    traits: "MessageTraitList",
  },
  additionalProperties: {},
}

const OperationTrait: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    tags: "TagList",
    summary: { type: "string" },
    description: { type: "string" },
    externalDocs: "ExternalDocs",
    operationId: { type: "string" },
    security: "SecurityRequirementList",

    bindings: "OperationBindings",
  },
  required: [],
}

const MessageTrait: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    messageId: { type: "string" },
    headers: "Schema",
    correlationId: "CorrelationId",

    schemaFormat: { type: "string" },
    contentType: { type: "string" },
    name: { type: "string" },
    title: { type: "string" },
    summary: { type: "string" },
    description: { type: "string" },
    tags: "TagList",
    externalDocs: "ExternalDocs",
    bindings: "MessageBindings",
    examples: "MessageExampleList",
  },
  additionalProperties: {},
}

const Operation: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    tags: "TagList",
    summary: { type: "string" },
    description: { type: "string" },
    externalDocs: "ExternalDocs",
    operationId: { type: "string" },
    security: "SecurityRequirementList",

    bindings: "OperationBindings",
    traits: "OperationTraitList",
    message: "Message",
  },
  required: [],
}

export const MessageExample: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    payload: { isExample: true },
    summary: { type: "string" },
    name: { type: "string" },
    headers: { type: "object" },
  },
}

const Components: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    messages: "NamedMessages",
    parameters: "NamedParameters",
    schemas: "NamedSchemas",
    correlationIds: "NamedCorrelationIds",
    messageTraits: "NamedMessageTraits",
    operationTraits: "NamedOperationTraits",
    securitySchemes: "NamedSecuritySchemes",
    servers: "ServerMap",
    serverVariables: "ServerVariablesMap",
    channels: "ChannelMap",
    serverBindings: "ServerBindings",
    channelBindings: "ChannelBindings",
    operationBindings: "OperationBindings",
    messageBindings: "MessageBindings",
  },
}

const ImplicitFlow: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    refreshUrl: { type: "string" },
    scopes: { type: "object", additionalProperties: { type: "string" } }, // TODO: validate scopes
    authorizationUrl: { type: "string" },
  },
  required: ["authorizationUrl", "scopes"],
}

const PasswordFlow: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    refreshUrl: { type: "string" },
    scopes: { type: "object", additionalProperties: { type: "string" } }, // TODO: validate scopes
    tokenUrl: { type: "string" },
  },
  required: ["tokenUrl", "scopes"],
}

const ClientCredentials: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    refreshUrl: { type: "string" },
    scopes: { type: "object", additionalProperties: { type: "string" } }, // TODO: validate scopes
    tokenUrl: { type: "string" },
  },
  required: ["tokenUrl", "scopes"],
}

const AuthorizationCode: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    refreshUrl: { type: "string" },
    authorizationUrl: { type: "string" },
    scopes: { type: "object", additionalProperties: { type: "string" } }, // TODO: validate scopes
    tokenUrl: { type: "string" },
  },
  required: ["authorizationUrl", "tokenUrl", "scopes"],
}

export const SecuritySchemeFlows: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    implicit: "ImplicitFlow",
    password: "PasswordFlow",
    clientCredentials: "ClientCredentials",
    authorizationCode: "AuthorizationCode",
  },
}

const SecurityScheme: NodeType = {
  properties: {
    type: {
      enum: [
        "userPassword",
        "apiKey",
        "X509",
        "symmetricEncryption",
        "asymmetricEncryption",
        "httpApiKey",
        "http",
        "oauth2",
        "openIdConnect",
        "plain",
        "scramSha256",
        "scramSha512",
        "gssapi",
      ],
    },
    description: { type: "string" },
    name: { type: "string" },
    in: { type: "string", enum: ["query", "header", "cookie", "user", "password"] },
    scheme: { type: "string" },
    bearerFormat: { type: "string" },
    flows: "SecuritySchemeFlows",
    openIdConnectUrl: { type: "string" },
  },
  required: byMember("type", ASYNC_SCHEME_REQUIRED, ["type"]),
  allowed: byMember(
    "type",
    {
      apiKey: ["type", "in", "description"],
      httpApiKey: ["type", "name", "in", "description"],
      http: ["type", "scheme", "bearerFormat", "description"],
      oauth2: ["type", "flows", "description"],
      openIdConnect: ["type", "openIdConnectUrl", "description"],
    },
    ["type", "description"],
  ),
  extensionsPrefix: "x-",
}

export const AsyncApi2Types: Record<string, NodeType> = {
  ...AsyncApiBindings,
  Root,
  Tag,
  TagList: listOf("Tag"),
  ServerMap,
  ExternalDocs,
  Server,
  ServerVariable,
  ServerVariablesMap: mapOf("ServerVariable"),
  SecurityRequirement,
  SecurityRequirementList: listOf("SecurityRequirement"),
  Info,
  Contact,
  License,
  ChannelMap,
  Channel,
  Parameter,
  ParametersMap: mapOf("Parameter"),
  Operation,
  Schema,
  MessageExample,
  SchemaProperties,
  DiscriminatorMapping,
  Discriminator,
  Components,
  NamedSchemas: mapOf("Schema"),
  NamedMessages: mapOf("Message"),
  NamedMessageTraits: mapOf("MessageTrait"),
  NamedOperationTraits: mapOf("OperationTrait"),
  NamedParameters: mapOf("Parameter"),
  NamedSecuritySchemes: mapOf("SecurityScheme"),
  NamedCorrelationIds: mapOf("CorrelationId"),
  ImplicitFlow,
  PasswordFlow,
  ClientCredentials,
  AuthorizationCode,
  SecuritySchemeFlows,
  SecurityScheme,
  Message,
  OperationTrait,
  OperationTraitList: listOf("OperationTrait"),
  MessageTrait,
  MessageTraitList: listOf("MessageTrait"),
  MessageExampleList: listOf("MessageExample"),
  CorrelationId,
  Dependencies,
}
