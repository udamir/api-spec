// Redocly's AsyncAPI 3 type tree (Redocly CLI 2.87.0 `packages/core/src/types/asyncapi3.ts`, MIT, see NOTICE).

import {
  AsyncApiBindings,
  ChannelBindings as BaseChannelBindings,
  MessageBindings as BaseMessageBindings,
  OperationBindings as BaseOperationBindings,
  Ros2Bindings,
  ServerBindings as BaseServerBindings,
} from "./document-schema-bindings.ts"
import {
  ASYNC_SCHEME_REQUIRED,
  CorrelationId,
  Tag,
  ServerMap,
  ExternalDocs,
  SecuritySchemeFlows,
  ServerVariable,
  Contact,
  License,
  MessageExample,
} from "./document-schema-async2.ts"
import { byMember, listOf, mapOf, multiFormat, type NodeType } from "./document-schema-types.ts"
import {
  Dependencies,
  Discriminator,
  DiscriminatorMapping,
  Schema,
  SchemaProperties,
} from "./document-schema-draft7.ts"

const Root: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    asyncapi: { type: "string" },
    info: "Info",
    id: { type: "string" },
    servers: "ServerMap",
    channels: "NamedChannels",
    components: "Components",
    operations: "NamedOperations",
    defaultContentType: { type: "string" },
  },
  required: ["asyncapi", "info"],
}

const Channel: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    address: { type: "string" },
    messages: "NamedMessages",
    title: { type: "string" },
    summary: { type: "string" },
    description: { type: "string" },
    servers: "ServerList",
    parameters: "ParametersMap",
    bindings: "ChannelBindings",
    tags: "TagList",
    externalDocs: "ExternalDocs",
  },
}

const Server: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    host: { type: "string" },
    pathname: { type: "string" },
    protocol: { type: "string" },
    protocolVersion: { type: "string" },
    description: { type: "string" },
    variables: "ServerVariablesMap",
    security: "SecuritySchemeList",
    bindings: "ServerBindings",
    externalDocs: "ExternalDocs",
    tags: "TagList",
  },
  required: ["host", "protocol"],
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
    tags: "TagList",
    externalDocs: "ExternalDocs",
  },
  required: ["title", "version"],
}

const Parameter: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    description: { type: "string" },
    enum: {
      type: "array",
      items: { type: "string" },
    },
    default: { type: "string" },
    examples: {
      type: "array",
      items: { type: "string" },
    },
    location: { type: "string" },
  },
}

const Message: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    headers: multiFormat,
    payload: multiFormat,
    correlationId: "CorrelationId",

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
}

const OperationTrait: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    tags: "TagList",
    title: { type: "string" },
    summary: { type: "string" },
    description: { type: "string" },
    externalDocs: "ExternalDocs",
    security: "SecuritySchemeList",

    bindings: "OperationBindings",
  },
  required: [],
}

const MessageTrait: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    headers: multiFormat,
    correlationId: "CorrelationId",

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
}

const Operation: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    action: { type: "string", enum: ["send", "receive"] },
    channel: "Channel",
    title: { type: "string" },
    tags: "TagList",
    summary: { type: "string" },
    description: { type: "string" },
    externalDocs: "ExternalDocs",
    operationId: { type: "string" },
    security: "SecuritySchemeList",

    bindings: "OperationBindings",
    traits: "OperationTraitList",
    messages: "MessageList",
    reply: "OperationReply",
  },
  required: ["action", "channel"],
}

const OperationReply: NodeType = {
  extensionsPrefix: "x-",
  properties: { channel: "Channel", messages: "MessageList", address: "OperationReplyAddress" },
}

const OperationReplyAddress: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    location: { type: "string" },
    description: { type: "string" },
  },
  required: ["location"],
}

const Components: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    messages: "NamedMessages",
    parameters: "NamedParameters",
    schemas: "NamedSchemas",
    replies: "NamedOperationReplies",
    replyAddresses: "NamedOperationRelyAddresses",
    correlationIds: "NamedCorrelationIds",
    messageTraits: "NamedMessageTraits",
    operationTraits: "NamedOperationTraits",
    tags: "NamedTags",
    externalDocs: "NamedExternalDocs",
    securitySchemes: "NamedSecuritySchemes",
    servers: "ServerMap",
    serverVariables: "ServerVariablesMap",
    channels: "NamedChannels",
    operations: "NamedOperations",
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
    availableScopes: { type: "object", additionalProperties: { type: "string" } },
    authorizationUrl: { type: "string" },
  },
  required: ["authorizationUrl", "availableScopes"],
}

const PasswordFlow: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    refreshUrl: { type: "string" },
    availableScopes: { type: "object", additionalProperties: { type: "string" } },
    tokenUrl: { type: "string" },
  },
  required: ["tokenUrl", "availableScopes"],
}

const ClientCredentials: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    refreshUrl: { type: "string" },
    availableScopes: { type: "object", additionalProperties: { type: "string" } },
    tokenUrl: { type: "string" },
  },
  required: ["tokenUrl", "availableScopes"],
}

const AuthorizationCode: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    refreshUrl: { type: "string" },
    authorizationUrl: { type: "string" },
    availableScopes: { type: "object", additionalProperties: { type: "string" } },
    tokenUrl: { type: "string" },
  },
  required: ["authorizationUrl", "tokenUrl", "availableScopes"],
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
    scopes: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: byMember("type", ASYNC_SCHEME_REQUIRED, ["type"]),
  allowed: byMember(
    "type",
    {
      apiKey: ["type", "in", "description"],
      httpApiKey: ["type", "name", "in", "description"],
      http: ["type", "scheme", "bearerFormat", "description"],
      oauth2: ["type", "flows", "description", "scopes"],
      openIdConnect: ["type", "openIdConnectUrl", "description", "scopes"],
    },
    ["type", "description"],
  ),
  extensionsPrefix: "x-",
}

const ServerBindings: NodeType = {
  ...BaseServerBindings,
  properties: {
    ...BaseServerBindings.properties,
    ros2: "Ros2ServerBinding",
  },
}

const ChannelBindings: NodeType = {
  ...BaseChannelBindings,
  properties: {
    ...BaseChannelBindings.properties,
    ros2: "Ros2ChannelBinding",
  },
}

const OperationBindings: NodeType = {
  ...BaseOperationBindings,
  properties: {
    ...BaseOperationBindings.properties,
    ros2: "Ros2OperationBinding",
  },
}

const MessageBindings: NodeType = {
  ...BaseMessageBindings,
  properties: {
    ...BaseMessageBindings.properties,
    ros2: "Ros2MessageBinding",
  },
}

const MultiFormatSchema: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    schema: "Schema",
    schemaFormat: { type: "string" },
  },
}

const NamedSchemas: NodeType = {
  properties: {},
  additionalProperties: multiFormat,
}

export const AsyncApi3Types: Record<string, NodeType> = {
  ...AsyncApiBindings,
  ...Ros2Bindings,
  ServerBindings,
  ChannelBindings,
  OperationBindings,
  MessageBindings,
  CorrelationId,
  SecuritySchemeFlows,
  ServerVariable,
  Contact,
  License,
  MessageExample,
  Tag,
  Dependencies,
  Schema,
  MultiFormatSchema,
  Discriminator,
  DiscriminatorMapping,
  SchemaProperties,
  ServerMap,
  ExternalDocs,
  Root,
  Channel,
  Parameter,
  Info,
  Server,
  MessageTrait,
  Operation,
  OperationReply,
  OperationReplyAddress,
  Components,
  ImplicitFlow,
  PasswordFlow,
  ClientCredentials,
  AuthorizationCode,
  SecurityScheme,
  Message,
  OperationTrait,
  ServerVariablesMap: mapOf("ServerVariable"),
  NamedTags: mapOf("Tag"),
  NamedExternalDocs: mapOf("ExternalDocs"),
  NamedChannels: mapOf("Channel"),
  ParametersMap: mapOf("Parameter"),
  NamedOperations: mapOf("Operation"),
  NamedOperationReplies: mapOf("OperationReply"),
  NamedOperationRelyAddresses: mapOf("OperationReplyAddress"),
  NamedSchemas,
  NamedMessages: mapOf("Message"),
  NamedMessageTraits: mapOf("MessageTrait"),
  NamedOperationTraits: mapOf("OperationTrait"),
  NamedParameters: mapOf("Parameter"),
  NamedSecuritySchemes: mapOf("SecurityScheme"),
  NamedCorrelationIds: mapOf("CorrelationId"),
  ServerList: listOf("Server"),
  SecuritySchemeList: listOf("SecurityScheme"),
  MessageList: listOf("Message"),
  OperationTraitList: listOf("OperationTrait"),
  MessageTraitList: listOf("MessageTrait"),
  MessageExampleList: listOf("MessageExample"),
  TagList: listOf("Tag"),
}
