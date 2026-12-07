// Redocly's OpenAPI 3.2 type tree (Redocly CLI 2.87.0 `packages/core/src/types/oas3_2.ts`, MIT, see NOTICE).

import { Oas3Types } from "./document-schema-oas3.ts"
import { Oas3_1Types } from "./document-schema-oas3-1.ts"
import { byMember, listOf, mapOf, mappingValue, type NodeType } from "./document-schema-types.ts"

const Root: NodeType = {
  ...Oas3_1Types.Root,
  properties: {
    ...Oas3_1Types.Root.properties,
    openapi: { type: "string", pattern: /^3\.2\.\d+(-.+)?$/ },
    $self: { type: "string" },
  },
}

const Tag: NodeType = {
  ...Oas3_1Types.Tag,
  properties: {
    ...Oas3_1Types.Tag.properties,
    kind: { type: "string" },
    parent: { type: "string" },
    summary: { type: "string" },
  },
}

const Server: NodeType = {
  ...Oas3_1Types.Server,
  properties: {
    ...Oas3_1Types.Server.properties,
    name: { type: "string" },
  },
}

const FLOW = ["type", "flows"]
const ADDED = ["oauth2MetadataUrl", "deprecated"]

const SecurityScheme: NodeType = {
  ...Oas3_1Types.SecurityScheme,
  properties: {
    ...Oas3_1Types.SecurityScheme.properties,
    deprecated: { type: "boolean" }, // added in OAS 3.2
    oauth2MetadataUrl: { type: "string" }, // added in OAS 3.2
  },
  // OpenAPI 3.2 adds `deprecated` and `oauth2MetadataUrl`
  allowed: byMember(
    "type",
    {
      apiKey: ["type", "name", "in", "description", "deprecated"],
      http: ["type", "scheme", "bearerFormat", "description", "deprecated"],
      oauth2: byMember(
        "flows",
        {
          implicit: [...FLOW, "authorizationUrl", "refreshUrl", "description", "scopes", ...ADDED],
          password: [...FLOW, "tokenUrl", "refreshUrl", "description", "scopes", ...ADDED],
          clientCredentials: [...FLOW, "tokenUrl", "refreshUrl", "description", "scopes", ...ADDED],
          authorizationCode: [...FLOW, "authorizationUrl", "refreshUrl", "tokenUrl", "description", "scopes", ...ADDED],
          deviceAuthorization: [...FLOW, "deviceAuthorizationUrl", "tokenUrl"],
        },
        [...FLOW, "authorizationUrl", "refreshUrl", "tokenUrl", "description", "scopes", ...ADDED],
      ),
      openIdConnect: ["type", "openIdConnectUrl", "description", "deprecated"],
      mutualTLS: ["type", "description", "deprecated"],
    },
    ["type", "description", "deprecated"],
  ),
}

const OAuth2Flows: NodeType = {
  ...Oas3_1Types.OAuth2Flows,
  properties: {
    ...Oas3_1Types.OAuth2Flows.properties,
    deviceAuthorization: "DeviceAuthorization",
  },
}

const DeviceAuthorization: NodeType = {
  properties: {
    deviceAuthorizationUrl: { type: "string" },
    tokenUrl: { type: "string" },
    refreshUrl: { type: "string" },
    scopes: {
      type: "object",
      additionalProperties: { type: "string" },
    },
  },
  required: ["deviceAuthorizationUrl", "tokenUrl", "scopes"],
  extensionsPrefix: "x-",
}

const PathItem: NodeType = {
  ...Oas3Types.PathItem,
  properties: {
    ...Oas3Types.PathItem.properties,
    query: "Operation",
    additionalOperations: mapOf("Operation"),
  },
}

const Parameter: NodeType = {
  ...Oas3_1Types.Parameter,
  properties: {
    ...Oas3_1Types.Parameter.properties,
    in: { enum: ["query", "header", "path", "cookie", "querystring"] },
    style: {
      enum: ["form", "simple", "label", "matrix", "spaceDelimited", "pipeDelimited", "deepObject", "cookie"],
    },
    explode: { type: "boolean" },
  },
}

const Response: NodeType = {
  ...Oas3_1Types.Response,
  properties: {
    ...Oas3_1Types.Response.properties,
    summary: { type: "string" },
  },
}

const MediaType: NodeType = {
  ...Oas3_1Types.MediaType,
  properties: {
    ...Oas3_1Types.MediaType.properties,
    itemSchema: "Schema",
    prefixEncoding: listOf("Encoding"),
    itemEncoding: "Encoding",
  },
}

const Encoding: NodeType = {
  ...Oas3Types.Encoding,
  properties: {
    ...Oas3Types.Encoding.properties,
    encoding: "EncodingMap",
    prefixEncoding: listOf("Encoding"),
    itemEncoding: "Encoding",
  },
}

const Discriminator: NodeType = {
  ...Oas3_1Types.Discriminator,
  properties: {
    ...Oas3_1Types.Discriminator.properties,
    defaultMapping: mappingValue,
  },
}

const Components: NodeType = {
  extensionsPrefix: "x-",
  properties: {
    ...Oas3_1Types.Components.properties,
    mediaTypes: "NamedMediaTypes",
  },
}

const Example: NodeType = {
  ...Oas3_1Types.Example,
  properties: {
    ...Oas3_1Types.Example.properties,
    dataValue: { resolvable: false },
    serializedValue: { type: "string" },
  },
}

const Xml: NodeType = {
  properties: {
    nodeType: { type: "string", enum: ["element", "attribute", "text", "cdata", "none"] },
    name: { type: "string" },
    namespace: { type: "string" },
    prefix: { type: "string" },
    attribute: { type: "boolean" },
    wrapped: { type: "boolean" }, // Deprecated in OAS 3.2: Use nodeType: "element" instead
  },
  extensionsPrefix: "x-",
}

// based on draft-2020-12
const Schema: NodeType = {
  ...Oas3_1Types.Schema,
  properties: {
    ...Oas3_1Types.Schema.properties,
    xml: "Xml",
  },
}

export const Oas3_2Types = {
  ...Oas3_1Types,
  Root,
  Tag,
  Server,
  SecurityScheme,
  OAuth2Flows,
  DeviceAuthorization,
  PathItem,
  Parameter,
  Response,
  MediaType,
  Encoding,
  Discriminator,
  Example,
  Xml,
  Schema,
  Components,
  NamedMediaTypes: mapOf("MediaType"),
} as const
