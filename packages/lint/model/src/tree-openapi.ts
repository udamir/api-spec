// OpenAPI 2.0 and 3.x kind trees. The 3.x version (3.0, 3.1, 3.2) is a parameter of one tree builder.

import { extend, listOf, mapOf, rule, SCOPE_OP, variant, type KindRule, type RuleSpec } from "./rules.ts"
import { leafRules, schemaRules, type LeafRules, type SchemaRules } from "./tree-schema.ts"

export type OpenApiVersion = "2.0" | "3.0" | "3.1" | "3.2"

const F = "openapi"
const k = (name: string): string => `oas:${name}`
const node = (name: string, spec: RuleSpec = {}): KindRule => rule(k(name), F, spec)

const METHODS_2 = ["get", "put", "post", "delete", "options", "head", "patch"]
const METHODS_3 = [...METHODS_2, "trace"]
const METHODS_3_2 = [...METHODS_3, "query"]

const methodChildren = (methods: readonly string[], operation: KindRule): Record<string, KindRule> =>
  Object.fromEntries(methods.map((method) => [method, operation]))

/** Rules shared by the 2.0 and 3.x trees. */
interface Common {
  readonly leaves: LeafRules
  readonly schemas: SchemaRules
  readonly security: KindRule
  readonly tags: KindRule
  readonly info: KindRule
  readonly securityScheme: KindRule
}

const common = (version: OpenApiVersion): Common => {
  const leaves = leafRules(F)
  const dialect = version === "2.0" ? "oas2" : version === "3.0" ? "oas3.0" : "2020-12"
  const flows = node("OAuthFlows", { any: node("OAuthFlow") })
  return {
    leaves,
    schemas: schemaRules(F, dialect, leaves),
    security: listOf(node("SecurityRequirement")),
    tags: listOf(node("Tag", { name: "member", tagService: true, children: { externalDocs: leaves.externalDocs } })),
    info: node("Info", { children: { contact: node("Contact"), license: node("License") } }),
    securityScheme: node("SecurityScheme", {
      labels: ["SecurityScheme"],
      name: "key",
      deprecatable: version === "3.2",
      children: { flows },
    }),
  }
}

const documentRule = (spec: RuleSpec): KindRule => node("Document", { labels: ["Api"], name: "infoTitle", ...spec })

// OpenAPI 2.0 ---------------------------------------------------------------------------------------------------

const swaggerValueRules = (c: Common): { readonly items: KindRule; readonly values: Record<string, KindRule> } => {
  const values = { enum: c.leaves.enumValues, default: c.leaves.defaultValue }
  const items = node("Items", { enumLike: true, type: "schema", children: values })
  extend(items, { children: { items } })
  return { items, values: { ...values, items } }
}

/** The Swagger 2.0 tree. */
export const openapi2Tree = (): KindRule => {
  const c = common("2.0")
  const { values } = swaggerValueRules(c)
  const parameter = node("Parameter", {
    labels: ["Input"],
    scope: SCOPE_OP.input,
    name: "member",
    type: "parameter",
    required: "member",
    enumLike: true,
    children: { schema: c.schemas.schema, ...values },
  })
  const header = node("Header", { labels: ["Output"], name: "key", type: "schema", enumLike: true, children: values })
  const response = node("Response", {
    labels: ["Output"],
    scope: SCOPE_OP.output,
    name: "key",
    children: { schema: c.schemas.schema, headers: mapOf(header), examples: mapOf(c.leaves.exampleValue) },
  })
  const parameters = listOf(parameter)
  const operation = node("Operation", {
    labels: ["Operation"],
    name: "operationId",
    deprecatable: true,
    children: {
      parameters,
      responses: node("Responses", { scope: SCOPE_OP.output, any: response, anySkipsExtensions: true }),
      security: c.security,
      externalDocs: c.leaves.externalDocs,
    },
  })
  const pathItem = node("PathItem", {
    scope: SCOPE_OP.none,
    name: "key",
    pathKey: true,
    children: { parameters, ...methodChildren(METHODS_2, operation) },
  })
  return documentRule({
    children: {
      info: c.info,
      paths: node("Paths", { any: pathItem, anySkipsExtensions: true }),
      definitions: c.schemas.types,
      parameters: mapOf(parameter),
      responses: mapOf(response),
      securityDefinitions: mapOf(c.securityScheme),
      security: c.security,
      tags: c.tags,
      externalDocs: c.leaves.externalDocs,
    },
  })
}

// OpenAPI 3.x ---------------------------------------------------------------------------------------------------

interface Content {
  readonly content: KindRule
  readonly headers: KindRule
  readonly header: KindRule
  readonly examples: KindRule
  readonly mediaType: KindRule
}

const contentRules = (c: Common, version: OpenApiVersion): Content => {
  const examples = mapOf(node("Example", { labels: ["Example"], name: "key" }))
  const example = c.leaves.exampleValue
  const schema = c.schemas.schema
  const mediaType = node("MediaType", { name: "key" })
  const content = mapOf(mediaType)
  const header = node("Header", {
    name: "key",
    type: "parameter",
    required: "member",
    deprecatable: true,
    children: { schema, content, examples, example },
  })
  const headers = mapOf(header)
  const encoding = node("Encoding", { name: "key", children: { headers } })
  const streaming: Record<string, KindRule> =
    version === "3.2"
      ? { itemSchema: schema, itemEncoding: encoding, prefixEncoding: listOf(encoding), encoding: mapOf(encoding) }
      : {}
  extend(encoding, { children: streaming })
  extend(mediaType, { children: { schema, examples, example, encoding: mapOf(encoding), ...streaming } })
  return { content, headers, header, examples, mediaType }
}

interface Operations {
  readonly pathItem: KindRule
  readonly callback: KindRule
  readonly parameter: KindRule
  readonly requestBody: KindRule
  readonly response: KindRule
  readonly link: KindRule
  readonly servers: KindRule
}

const operationRules = (c: Common, x: Content, version: OpenApiVersion): Operations => {
  const variables = mapOf(node("ServerVariable", { name: "key" }))
  const server = node("Server", { labels: ["Server"], name: "member", children: { variables } })
  const servers = listOf(server)
  const parameter = node("Parameter", {
    labels: ["Input"],
    scope: SCOPE_OP.input,
    name: "member",
    type: "parameter",
    required: "member",
    deprecatable: true,
    children: { schema: c.schemas.schema, content: x.content, examples: x.examples, example: c.leaves.exampleValue },
  })
  const parameters = listOf(parameter)
  const requestBody = node("RequestBody", {
    labels: ["Input"],
    scope: SCOPE_OP.input,
    required: "member",
    children: { content: x.content },
  })
  const link = node("Link", { name: "key", children: { server } })
  const response = node("Response", {
    labels: ["Output"],
    scope: SCOPE_OP.output,
    name: "key",
    children: { headers: mapOf(variant(x.header, { labels: ["Output"] })), content: x.content, links: mapOf(link) },
  })
  const pathItem = node("PathItem", { scope: SCOPE_OP.none, name: "key" })
  const callback = node("Callback", {
    scope: SCOPE_OP.invert,
    name: "key",
    any: variant(pathItem, { pathKey: true }),
    anySkipsExtensions: true,
  })
  const operation = node("Operation", {
    labels: ["Operation"],
    name: "operationId",
    deprecatable: true,
    children: {
      parameters,
      requestBody,
      responses: node("Responses", { scope: SCOPE_OP.output, any: response, anySkipsExtensions: true }),
      callbacks: mapOf(callback),
      security: c.security,
      servers,
      externalDocs: c.leaves.externalDocs,
    },
  })
  const methods = methodChildren(version === "3.2" ? METHODS_3_2 : METHODS_3, operation)
  if (version === "3.2") methods["additionalOperations"] = mapOf(operation)
  extend(pathItem, { children: { parameters, servers, ...methods } })
  return { pathItem, callback, parameter, requestBody, response, link, servers }
}

const componentsRule = (c: Common, x: Content, o: Operations, version: OpenApiVersion): KindRule => {
  const children: Record<string, KindRule> = {
    schemas: c.schemas.types,
    responses: mapOf(o.response),
    parameters: mapOf(o.parameter),
    examples: x.examples,
    requestBodies: mapOf(o.requestBody),
    headers: x.headers,
    securitySchemes: mapOf(c.securityScheme),
    links: mapOf(o.link),
    callbacks: mapOf(o.callback),
  }
  if (version !== "3.0") children["pathItems"] = mapOf(o.pathItem)
  if (version === "3.2") children["mediaTypes"] = x.content
  return node("Components", { children })
}

/** The OpenAPI 3.x tree of a minor version. */
export const openapi3Tree = (version: "3.0" | "3.1" | "3.2"): KindRule => {
  const c = common(version)
  const x = contentRules(c, version)
  const o = operationRules(c, x, version)
  const children: Record<string, KindRule> = {
    info: c.info,
    servers: o.servers,
    paths: node("Paths", { any: variant(o.pathItem, { pathKey: true }), anySkipsExtensions: true }),
    components: componentsRule(c, x, o, version),
    security: c.security,
    tags: c.tags,
    externalDocs: c.leaves.externalDocs,
  }
  if (version !== "3.0") children["webhooks"] = rule("", F, { scope: SCOPE_OP.invert, any: o.pathItem })
  return documentRule({ children })
}
