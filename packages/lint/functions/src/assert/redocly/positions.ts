// Redocly's node types (Redocly CLI 2.87.0 `types/{oas2,oas3,oas3_1,oas3_2,asyncapi2,asyncapi3}.ts`, MIT) placed on
// fast-lint's model per spec version: a type is a model kind (`Operation` → `oas:Operation`), a member of model nodes
// the model does not make a node (`MediaTypesMap` → `content` of a request body, response, parameter or header), the
// items of such a member (`XCodeSample` → each item of `x-codeSamples`), or one model kind told apart by its key
// (`ImplicitFlow` → `oas:OAuthFlow` under `implicit`).

/** A spec version of Redocly's configuration sections that the model has kinds for. */
export type RedoclyVersion = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3"

export interface TypePosition {
  /** Model kinds that are the subject, or that hold it when `members` is given. */
  readonly kinds: readonly string[]
  /** Paths below the holder (alternatives); a last `*` stands for every item of the list or map there. */
  readonly members?: readonly (readonly string[])[]
  /** The model node's key (of the subject, or of its holder) is one of these (a kind split by key). */
  readonly keys?: readonly string[]
  /** The member's value decides its type (Redocly's function types): only values it accepts. */
  readonly accepts?: (value: unknown) => boolean
}

export type TypeTable = Readonly<Record<string, TypePosition>>

const kindOf = (...kinds: string[]): TypePosition => ({ kinds })

/** A member at one or more paths (`a/b`, `a/*`) of the holder kinds. */
const member = (kinds: readonly string[], ...paths: string[]): TypePosition => ({
  kinds,
  members: paths.map((path) => path.split("/")),
})

/** Redocly's multi-format schema: an object with a `schema` member. */
const isMultiFormat = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.hasOwn(value, "schema")

const split = (kinds: readonly string[], ...keys: string[]): TypePosition => ({ kinds, keys })

const OAS = (name: string): string => `oas:${name}`
const ASYNC = (name: string): string => `asyncapi:${name}`

const oasKinds = (...names: string[]): string[] => names.map(OAS)
const asyncKinds = (...names: string[]): string[] => names.map(ASYNC)

const OAS_COMMON: TypeTable = {
  Root: kindOf(OAS("Document")),
  Info: kindOf(OAS("Info")),
  Contact: kindOf(OAS("Contact")),
  License: kindOf(OAS("License")),
  Logo: member(oasKinds("Info"), "x-logo"),
  Tag: kindOf(OAS("Tag")),
  TagList: member(oasKinds("Document"), "tags"),
  TagGroups: member(oasKinds("Document"), "x-tagGroups"),
  TagGroup: member(oasKinds("Document"), "x-tagGroups/*"),
  ExternalDocs: kindOf(OAS("ExternalDocs")),
  SecurityRequirement: kindOf(OAS("SecurityRequirement")),
  SecurityRequirementList: member(oasKinds("Document", "Operation"), "security"),
  Paths: kindOf(OAS("Paths")),
  PathItem: kindOf(OAS("PathItem")),
  Operation: kindOf(OAS("Operation")),
  Parameter: kindOf(OAS("Parameter")),
  ParameterList: member(oasKinds("PathItem", "Operation"), "parameters"),
  Responses: kindOf(OAS("Responses")),
  Response: kindOf(OAS("Response")),
  Header: kindOf(OAS("Header")),
  Schema: kindOf(OAS("Schema")),
  Xml: kindOf(OAS("XML")),
  SchemaProperties: member(oasKinds("Schema"), "properties"),
  SecurityScheme: kindOf(OAS("SecurityScheme")),
  EnumDescriptions: member(oasKinds("Schema"), "x-enumDescriptions"),
  XCodeSampleList: member(oasKinds("Operation"), "x-codeSamples", "x-code-samples"),
  XCodeSample: member(oasKinds("Operation"), "x-codeSamples/*", "x-code-samples/*"),
}

const OAS2: TypeTable = {
  ...OAS_COMMON,
  ParameterItems: kindOf(OAS("Items")),
  ExamplesMap: member(oasKinds("Parameter"), "x-examples"),
  Example: member(oasKinds("Parameter"), "x-examples/*"),
  Examples: member(oasKinds("Response"), "examples"),
  NamedSchemas: member(oasKinds("Document"), "definitions"),
  NamedResponses: member(oasKinds("Document"), "responses"),
  NamedParameters: member(oasKinds("Document"), "parameters"),
  NamedSecuritySchemes: member(oasKinds("Document"), "securityDefinitions"),
  Scopes: member(oasKinds("SecurityScheme"), "scopes"),
  XServerList: member(oasKinds("Document"), "x-servers"),
  XServer: member(oasKinds("Document"), "x-servers/*"),
}

const FLOWS = ["implicit", "password", "clientCredentials", "authorizationCode"] as const

const OAS3_0: TypeTable = {
  ...OAS_COMMON,
  Server: kindOf(OAS("Server")),
  ServerList: member(oasKinds("Document", "PathItem", "Operation"), "servers"),
  ServerVariable: kindOf(OAS("ServerVariable")),
  ServerVariablesMap: member(oasKinds("Server"), "variables"),
  Callback: kindOf(OAS("Callback")),
  CallbacksMap: member(oasKinds("Operation"), "callbacks"),
  RequestBody: kindOf(OAS("RequestBody")),
  MediaTypesMap: member(oasKinds("RequestBody", "Response", "Parameter", "Header"), "content"),
  MediaType: kindOf(OAS("MediaType")),
  Example: kindOf(OAS("Example")),
  ExamplesMap: member(oasKinds("MediaType", "Parameter", "Header"), "examples"),
  Encoding: kindOf(OAS("Encoding")),
  EncodingMap: member(oasKinds("MediaType"), "encoding"),
  HeadersMap: member(oasKinds("Response", "Encoding"), "headers"),
  Link: kindOf(OAS("Link")),
  LinksMap: member(oasKinds("Response"), "links"),
  AllOf: member(oasKinds("Schema"), "allOf"),
  AnyOf: member(oasKinds("Schema"), "anyOf"),
  OneOf: member(oasKinds("Schema"), "oneOf"),
  Discriminator: kindOf(OAS("Discriminator")),
  DiscriminatorMapping: member(oasKinds("Discriminator"), "mapping"),
  Components: kindOf(OAS("Components")),
  NamedSchemas: member(oasKinds("Components"), "schemas"),
  NamedResponses: member(oasKinds("Components"), "responses"),
  NamedParameters: member(oasKinds("Components"), "parameters"),
  NamedExamples: member(oasKinds("Components"), "examples"),
  NamedRequestBodies: member(oasKinds("Components"), "requestBodies"),
  NamedHeaders: member(oasKinds("Components"), "headers"),
  NamedSecuritySchemes: member(oasKinds("Components"), "securitySchemes"),
  NamedLinks: member(oasKinds("Components"), "links"),
  NamedCallbacks: member(oasKinds("Components"), "callbacks"),
  OAuth2Flows: kindOf(OAS("OAuthFlows")),
  ImplicitFlow: split(oasKinds("OAuthFlow"), FLOWS[0]),
  PasswordFlow: split(oasKinds("OAuthFlow"), FLOWS[1]),
  ClientCredentials: split(oasKinds("OAuthFlow"), FLOWS[2]),
  AuthorizationCode: split(oasKinds("OAuthFlow"), FLOWS[3]),
  XUsePkce: {
    ...member(oasKinds("OAuthFlow"), "x-usePkce"),
    keys: ["authorizationCode"],
    accepts: (value) => typeof value !== "boolean",
  },
  WebhooksMap: member(oasKinds("Document"), "x-webhooks"),
}

const OAS3_1: TypeTable = {
  ...OAS3_0,
  WebhooksMap: member(oasKinds("Document"), "webhooks"),
  PatternProperties: member(oasKinds("Schema"), "patternProperties"),
  NamedPathItems: member(oasKinds("Components"), "pathItems"),
  DependentRequired: member(oasKinds("Schema"), "dependentRequired"),
}

const OAS3_2: TypeTable = {
  ...OAS3_1,
  DeviceAuthorization: split(oasKinds("OAuthFlow"), "deviceAuthorization"),
  NamedMediaTypes: member(oasKinds("Components"), "mediaTypes"),
}

const ASYNC_COMMON: TypeTable = {
  Root: kindOf(ASYNC("Document")),
  Info: kindOf(ASYNC("Info")),
  Contact: kindOf(ASYNC("Contact")),
  License: kindOf(ASYNC("License")),
  Tag: kindOf(ASYNC("Tag")),
  ExternalDocs: kindOf(ASYNC("ExternalDocs")),
  Server: kindOf(ASYNC("Server")),
  ServerMap: member(asyncKinds("Document", "Components"), "servers"),
  ServerVariable: kindOf(ASYNC("ServerVariable")),
  ServerVariablesMap: member(asyncKinds("Server"), "variables"),
  Channel: kindOf(ASYNC("Channel")),
  Parameter: kindOf(ASYNC("Parameter")),
  ParametersMap: member(asyncKinds("Channel"), "parameters"),
  Operation: kindOf(ASYNC("Operation")),
  OperationTrait: kindOf(ASYNC("OperationTrait")),
  Message: kindOf(ASYNC("Message")),
  MessageTrait: kindOf(ASYNC("MessageTrait")),
  MessageExample: kindOf(ASYNC("MessageExample")),
  CorrelationId: kindOf(ASYNC("CorrelationId")),
  Schema: kindOf(ASYNC("Schema")),
  SchemaProperties: member(asyncKinds("Schema"), "properties"),
  Components: kindOf(ASYNC("Components")),
  NamedSchemas: member(asyncKinds("Components"), "schemas"),
  NamedMessages: member(asyncKinds("Components"), "messages"),
  NamedParameters: member(asyncKinds("Components"), "parameters"),
  NamedSecuritySchemes: member(asyncKinds("Components"), "securitySchemes"),
  NamedMessageTraits: member(asyncKinds("Components"), "messageTraits"),
  NamedOperationTraits: member(asyncKinds("Components"), "operationTraits"),
  NamedCorrelationIds: member(asyncKinds("Components"), "correlationIds"),
  SecurityScheme: kindOf(ASYNC("SecurityScheme")),
  SecuritySchemeFlows: kindOf(ASYNC("OAuthFlows")),
  ImplicitFlow: split(asyncKinds("OAuthFlow"), FLOWS[0]),
  PasswordFlow: split(asyncKinds("OAuthFlow"), FLOWS[1]),
  ClientCredentials: split(asyncKinds("OAuthFlow"), FLOWS[2]),
  AuthorizationCode: split(asyncKinds("OAuthFlow"), FLOWS[3]),
  Discriminator: member(asyncKinds("Schema"), "discriminator"),
  DiscriminatorMapping: member(asyncKinds("Schema"), "discriminator/mapping"),
  Dependencies: member(asyncKinds("Schema"), "dependencies"),
  OperationTraitList: member(asyncKinds("Operation"), "traits"),
  MessageTraitList: member(asyncKinds("Message"), "traits"),
  MessageExampleList: member(asyncKinds("Message", "MessageTrait"), "examples"),
  ServerBindings: member(asyncKinds("Server"), "bindings"),
  ChannelBindings: member(asyncKinds("Channel"), "bindings"),
  OperationBindings: member(asyncKinds("Operation", "OperationTrait"), "bindings"),
  MessageBindings: member(asyncKinds("Message", "MessageTrait"), "bindings"),
}

const TAGGED_2 = asyncKinds("Document", "Server", "Operation", "OperationTrait", "Message", "MessageTrait")

const ASYNC2: TypeTable = {
  ...ASYNC_COMMON,
  ChannelMap: member(asyncKinds("Document", "Components"), "channels"),
  TagList: member(TAGGED_2, "tags"),
  SecurityRequirement: kindOf(ASYNC("SecurityRequirement")),
  SecurityRequirementList: member(asyncKinds("Server", "Operation", "OperationTrait"), "security"),
}

const TAGGED_3 = asyncKinds("Info", "Server", "Channel", "Operation", "OperationTrait", "Message", "MessageTrait")

const ASYNC3: TypeTable = {
  ...ASYNC_COMMON,
  NamedChannels: member(asyncKinds("Document", "Components"), "channels"),
  NamedOperations: member(asyncKinds("Document", "Components"), "operations"),
  NamedMessages: member(asyncKinds("Channel", "Components"), "messages"),
  OperationReply: kindOf(ASYNC("Reply")),
  OperationReplyAddress: kindOf(ASYNC("ReplyAddress")),
  NamedOperationReplies: member(asyncKinds("Components"), "replies"),
  NamedOperationRelyAddresses: member(asyncKinds("Components"), "replyAddresses"),
  NamedTags: member(asyncKinds("Components"), "tags"),
  NamedExternalDocs: member(asyncKinds("Components"), "externalDocs"),
  MultiFormatSchema: {
    ...member(asyncKinds("Message", "MessageTrait", "Components"), "payload", "headers", "schemas/*"),
    accepts: isMultiFormat,
  },
  ServerList: member(asyncKinds("Channel"), "servers"),
  SecuritySchemeList: member(asyncKinds("Server", "Operation", "OperationTrait"), "security"),
  MessageList: member(asyncKinds("Operation", "Reply"), "messages"),
  TagList: member(TAGGED_3, "tags"),
}

/** Redocly's types per spec version. */
export const TYPE_TABLES: Readonly<Record<RedoclyVersion, TypeTable>> = {
  oas2: OAS2,
  oas3_0: OAS3_0,
  oas3_1: OAS3_1,
  oas3_2: OAS3_2,
  async2: ASYNC2,
  async3: ASYNC3,
}

/** The position of a type in a version; undefined when the version has no such type. */
export const positionOf = (version: RedoclyVersion, type: string): TypePosition | undefined =>
  Object.hasOwn(TYPE_TABLES[version], type) ? TYPE_TABLES[version][type] : undefined

const OAUTH_FLOWS: Readonly<Record<string, string>> = {
  implicit: "ImplicitFlow",
  password: "PasswordFlow",
  clientCredentials: "ClientCredentials",
  authorizationCode: "AuthorizationCode",
  deviceAuthorization: "DeviceAuthorization",
}

const RENAMED: Readonly<Record<string, string>> = {
  Document: "Root",
  XML: "Xml",
  Items: "ParameterItems",
  Reply: "OperationReply",
  ReplyAddress: "OperationReplyAddress",
}

/** The Redocly type of a model node (its kind, told apart by key where Redocly splits it). */
export const typeOfKind = (kind: string, key: string | number | undefined): string | undefined => {
  const separator = kind.indexOf(":")
  const local = kind.slice(separator + 1)
  if (local === "OAuthFlow") return Object.hasOwn(OAUTH_FLOWS, String(key)) ? OAUTH_FLOWS[String(key)] : undefined
  if (local === "OAuthFlows") return kind.startsWith("oas:") ? "OAuth2Flows" : "SecuritySchemeFlows"
  return Object.hasOwn(RENAMED, local) ? RENAMED[local] : local
}

/** Every model kind a version's types name (the subscriptions of the `any` subject). */
export const kindsOf = (table: TypeTable): string[] => [
  ...new Set(Object.values(table).flatMap((position) => position.kinds)),
]
