// AsyncAPI 2.x and 3.x kind trees. The minor version is a parameter: it adds the members later minors define.

import { getProp, getString } from "./json.ts"
import { listOf, mapOf, rule, SCOPE_OP, variant, type KindRule, type RuleSpec } from "./rules.ts"
import { leafRules, schemaRules, type LeafRules, type SchemaRules } from "./tree-schema.ts"

const F = "asyncapi"
const node = (name: string, spec: RuleSpec = {}): KindRule => rule(`asyncapi:${name}`, F, spec)

const JSON_SCHEMA_FORMATS = ["application/vnd.aai.asyncapi", "application/schema+", "application/vnd.oai.openapi"]

/** True when a `schemaFormat` names a JSON Schema dialect (the AsyncAPI schema when absent). */
export const isJsonSchemaFormat = (format: unknown): boolean =>
  format === undefined || (typeof format === "string" && JSON_SCHEMA_FORMATS.some((p) => format.startsWith(p)))

const BINDING_SCHEMAS = ["query", "headers", "groupId", "clientId", "key", "correlationData"]

interface Common {
  readonly leaves: LeafRules
  readonly schemas: SchemaRules
  readonly bindings: KindRule
  readonly tags: KindRule
  readonly correlationId: KindRule
  readonly examples: KindRule
  readonly securityScheme: KindRule
  readonly serverVariable: KindRule
}

const common = (): Common => {
  const leaves = leafRules(F)
  const schemas = schemaRules(F, "draft7", leaves)
  const protocol = rule("", F, { children: Object.fromEntries(BINDING_SCHEMAS.map((key) => [key, schemas.schema])) })
  return {
    leaves,
    schemas,
    bindings: node("Bindings", { any: protocol }),
    tags: listOf(node("Tag", { name: "member", children: { externalDocs: leaves.externalDocs } })),
    correlationId: node("CorrelationId", { name: "key" }),
    examples: listOf(node("MessageExample", { labels: ["Example"], name: "member" })),
    securityScheme: node("SecurityScheme", {
      labels: ["SecurityScheme"],
      name: "key",
      children: { flows: node("OAuthFlows", { any: node("OAuthFlow") }) },
    }),
    serverVariable: node("ServerVariable", { name: "key" }),
  }
}

const traitChildren = (c: Common): Record<string, KindRule> => ({
  tags: c.tags,
  externalDocs: c.leaves.externalDocs,
  bindings: c.bindings,
})

const messageTrait = (c: Common, headers: KindRule): KindRule =>
  node("MessageTrait", {
    name: "key",
    children: { headers, correlationId: c.correlationId, examples: c.examples, ...traitChildren(c) },
  })

const messageRule = (c: Common, schemas: { headers: KindRule; payload: KindRule }): KindRule =>
  node("Message", {
    ioByScope: true,
    name: "message",
    children: {
      headers: schemas.headers,
      payload: schemas.payload,
      correlationId: c.correlationId,
      traits: listOf(messageTrait(c, schemas.headers)),
      examples: c.examples,
      ...traitChildren(c),
    },
  })

const infoRule = (c: Common, v3: boolean): KindRule =>
  node("Info", {
    children: {
      contact: node("Contact"),
      license: node("License"),
      ...(v3 ? { tags: c.tags, externalDocs: c.leaves.externalDocs } : {}),
    },
  })

const documentRule = (children: Record<string, KindRule>): KindRule =>
  node("Document", { labels: ["Api"], name: "infoTitle", children })

const bindingMaps = (c: Common): Record<string, KindRule> =>
  Object.fromEntries(["server", "channel", "operation", "message"].map((n) => [`${n}Bindings`, mapOf(c.bindings)]))

// AsyncAPI 2.x --------------------------------------------------------------------------------------------------

const operation2 = (c: Common, message: KindRule, minor: number): KindRule => {
  const oneOf = rule("", F, { children: { oneOf: listOf(message) } })
  const messageSite = variant(message, {
    select: (value) => (Array.isArray(getProp(value, "oneOf")) ? oneOf : message),
    picks: [oneOf, message],
  })
  const children: Record<string, KindRule> = {
    message: messageSite,
    traits: listOf(node("OperationTrait", { name: "key", children: traitChildren(c) })),
    ...traitChildren(c),
  }
  if (minor >= 4) children["security"] = listOf(node("SecurityRequirement"))
  return node("Operation", { labels: ["Operation"], name: "operationId", children })
}

/** The AsyncAPI 2.x tree of a minor version (2.0–2.6; later 2.x minors use 2.6). */
export const asyncapi2Tree = (minor: number): KindRule => {
  const c = common()
  const payloadSchema = variant(c.schemas.schema, { labels: ["Type"] })
  const payload = variant(payloadSchema, {
    select: (_value, container) => (isJsonSchemaFormat(getProp(container, "schemaFormat")) ? payloadSchema : undefined),
    picks: [payloadSchema],
  })
  const message = messageRule(c, { headers: c.schemas.schema, payload })
  const operation = operation2(c, message, minor)
  const parameter = node("Parameter", { name: "key", children: { schema: c.schemas.schema } })
  const channel = node("Channel", {
    name: "key",
    deprecatable: true,
    children: {
      parameters: mapOf(parameter),
      publish: variant(operation, { scope: SCOPE_OP.input }),
      subscribe: variant(operation, { scope: SCOPE_OP.output }),
      bindings: c.bindings,
    },
  })
  const serverChildren: Record<string, KindRule> = {
    variables: mapOf(c.serverVariable),
    security: listOf(node("SecurityRequirement")),
    bindings: c.bindings,
  }
  if (minor >= 5) serverChildren["tags"] = c.tags
  const server = node("Server", { labels: ["Server"], name: "key", children: serverChildren })
  const components: Record<string, KindRule> = {
    schemas: c.schemas.types,
    messages: mapOf(message),
    securitySchemes: mapOf(c.securityScheme),
    parameters: mapOf(parameter),
    correlationIds: mapOf(c.correlationId),
    operationTraits: mapOf(node("OperationTrait", { name: "key", children: traitChildren(c) })),
    messageTraits: mapOf(messageTrait(c, c.schemas.schema)),
    ...bindingMaps(c),
  }
  if (minor >= 3) Object.assign(components, { servers: mapOf(server), channels: mapOf(channel) })
  if (minor >= 4) components["serverVariables"] = mapOf(c.serverVariable)
  return documentRule({
    info: infoRule(c, false),
    servers: mapOf(server),
    channels: mapOf(channel),
    components: node("Components", { children: components }),
    tags: c.tags,
    externalDocs: c.leaves.externalDocs,
  })
}

// AsyncAPI 3.x --------------------------------------------------------------------------------------------------

/** A Schema, or a Multi Format Schema Object (`{ schemaFormat, schema }`) whose format is a JSON Schema dialect. */
const multiFormat = (schema: KindRule): KindRule => {
  const wrapper = rule("", F, { children: { schema } })
  return variant(schema, {
    select: (value) => {
      const format = getString(value, "schemaFormat")
      if (format === undefined) return schema
      return isJsonSchemaFormat(format) ? wrapper : undefined
    },
    picks: [schema, wrapper],
  })
}

interface Parts3 {
  readonly message: KindRule
  readonly channel: KindRule
  readonly operation: KindRule
  readonly reply: KindRule
  readonly server: KindRule
  readonly parameter: KindRule
}

const parts3 = (c: Common): Parts3 => {
  // a link to a channel or server: its reference is collected, not followed (it is not containment)
  const link = rule("", F, { deref: false })
  const headers = multiFormat(c.schemas.schema)
  const message = messageRule(c, { headers, payload: multiFormat(variant(c.schemas.schema, { labels: ["Type"] })) })
  const parameter = node("Parameter", {
    name: "key",
    enumLike: true,
    children: { enum: c.leaves.enumValues, default: c.leaves.defaultValue, examples: c.leaves.exampleValues },
  })
  const channel = node("Channel", {
    name: "key",
    children: { messages: mapOf(message), parameters: mapOf(parameter), servers: listOf(link), ...traitChildren(c) },
  })
  const reply = node("Reply", {
    scope: SCOPE_OP.flip,
    children: { address: node("ReplyAddress"), channel: link, messages: listOf(message) },
  })
  const security = listOf(c.securityScheme)
  const operation = node("Operation", {
    labels: ["Operation"],
    name: "key",
    scope: SCOPE_OP.action,
    children: {
      channel: link,
      messages: listOf(message),
      reply,
      traits: listOf(node("OperationTrait", { name: "key", children: { security, ...traitChildren(c) } })),
      security,
      ...traitChildren(c),
    },
  })
  const server = node("Server", {
    labels: ["Server"],
    name: "key",
    children: { variables: mapOf(c.serverVariable), security, ...traitChildren(c) },
  })
  return { message, channel, operation, reply, server, parameter }
}

const components3 = (c: Common, p: Parts3): KindRule =>
  node("Components", {
    children: {
      schemas: mapOf(multiFormat(c.schemas.type)),
      servers: mapOf(p.server),
      channels: mapOf(p.channel),
      operations: mapOf(p.operation),
      messages: mapOf(p.message),
      securitySchemes: mapOf(c.securityScheme),
      serverVariables: mapOf(c.serverVariable),
      parameters: mapOf(p.parameter),
      correlationIds: mapOf(c.correlationId),
      replies: mapOf(p.reply),
      replyAddresses: mapOf(node("ReplyAddress")),
      tags: mapOf(node("Tag", { name: "member", children: { externalDocs: c.leaves.externalDocs } })),
      externalDocs: mapOf(c.leaves.externalDocs),
      operationTraits: mapOf(node("OperationTrait", { name: "key", children: traitChildren(c) })),
      messageTraits: mapOf(messageTrait(c, multiFormat(c.schemas.schema))),
      ...bindingMaps(c),
    },
  })

/** The AsyncAPI 3.x tree (3.0, 3.1: the minors differ only in members that hold no kinds). */
export const asyncapi3Tree = (): KindRule => {
  const c = common()
  const p = parts3(c)
  return documentRule({
    info: infoRule(c, true),
    servers: mapOf(p.server),
    channels: mapOf(p.channel),
    operations: mapOf(p.operation),
    components: components3(c, p),
  })
}
