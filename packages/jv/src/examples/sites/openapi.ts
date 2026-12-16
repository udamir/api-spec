// The built-in site table: where a document of each format holds examples (media types, parameters, headers,
// OpenAPI 2.0 responses, AsyncAPI messages, schemas, Arazzo inputs, GraphAPI arguments and input fields) with the API
// side of each, and the schema positions that `closed` closes. A linter passes the positions its own walk found
// (`ExampleValidatorOptions.schemas`); hosts that do not lint use this table.

import { isObject, isPlainObject, type JsonObject, type JsonPath } from "../../core/base.ts"
import type { Scope } from "../../core/types.ts"
import { isRef } from "../json.ts"
import type { ExampleSite, ExampleVersion, SchemaPosition } from "../types.ts"

/** What the walk collects. */
export interface Table {
  readonly sites: ExampleSite[]
  readonly schemas: SchemaPosition[]
  readonly seen: Set<object>
  /** The prefix of site kinds (`oas`, `asyncapi`, `arazzo`). */
  readonly family: "oas" | "asyncapi" | "arazzo"
}

/** Members whose value is one schema, a list of schemas, or a map of schemas. */
const ONE = [
  "items",
  "additionalProperties",
  "not",
  "if",
  "then",
  "else",
  "contains",
  "propertyNames",
  "unevaluatedItems",
  "unevaluatedProperties",
  "additionalItems",
  "contentSchema",
]
const LIST = ["allOf", "anyOf", "oneOf", "prefixItems", "items"]
const MAP = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]

/** Each entry of an object member (own members of a plain object). */
export const entries = (value: unknown, key: string): (readonly [string, unknown])[] => {
  const member = isPlainObject(value) ? value[key] : undefined
  return isPlainObject(member) ? Object.entries(member) : []
}

/** The member of a plain object. */
export const memberOf = (value: unknown, key: string): unknown => (isPlainObject(value) ? value[key] : undefined)

/** A site of the table: an object that is not a reference. */
export const addSite = (table: Table, site: ExampleSite): void => {
  if (isPlainObject(site.value) && !isRef(site.value)) table.sites.push(site)
}

/** A schema and its subschemas: a position each, a site each (references are positions, not followed). */
export const addSchema = (table: Table, value: unknown, at: JsonPath): void => {
  if (!isObject(value) || table.seen.has(value)) return
  table.seen.add(value)
  table.schemas.push({ path: at, value })
  if (typeof value["$ref"] === "string") return
  table.sites.push({ kind: `${table.family}:Schema`, value, at, scope: null })
  for (const key of ONE) if (isObject(value[key])) addSchema(table, value[key], [...at, key])
  for (const key of LIST) {
    const list = value[key]
    if (Array.isArray(list)) list.forEach((item: unknown, i) => addSchema(table, item, [...at, key, i]))
  }
  for (const key of MAP) for (const [name, item] of entries(value, key)) addSchema(table, item, [...at, key, name])
}

const flip = (scope: Scope, inverted: boolean): Scope => {
  if (!inverted || scope === null) return scope
  return scope === "request" ? "response" : "request"
}

/** An OpenAPI walk position: the table, the version, and whether callbacks or webhooks inverted the sides. */
interface Walk {
  readonly table: Table
  readonly version: ExampleVersion
  readonly inverted: boolean
}

const media = (walk: Walk, value: unknown, at: JsonPath, scope: Scope): void => {
  for (const [type, item] of entries(value, "content")) {
    const path = [...at, "content", type]
    addSite(walk.table, { kind: "oas:MediaType", value: item, at: path, scope: flip(scope, walk.inverted) })
    addSchema(walk.table, memberOf(item, "schema"), [...path, "schema"])
    addSchema(walk.table, memberOf(item, "itemSchema"), [...path, "itemSchema"])
  }
}

/** A parameter, header or 2.0 response: a site, its `schema`, its `content` media types. */
const holder = (walk: Walk, { kind, value, at, scope }: ExampleSite): void => {
  if (isRef(value)) return
  addSite(walk.table, { kind, value, at, scope: flip(scope, walk.inverted) })
  addSchema(walk.table, memberOf(value, "schema"), [...at, "schema"])
  media(walk, value, at, scope)
}

const response = (walk: Walk, value: unknown, at: JsonPath): void => {
  if (isRef(value)) return
  if (walk.version === "oas2") holder(walk, { kind: "oas:Response", value, at, scope: "response" })
  else media(walk, value, at, "response")
  for (const [name, header] of entries(value, "headers"))
    holder(walk, { kind: "oas:Header", value: header, at: [...at, "headers", name], scope: "response" })
}

const parameters = (walk: Walk, value: unknown, at: JsonPath): void => {
  const list = memberOf(value, "parameters")
  if (Array.isArray(list))
    list.forEach((item: unknown, i) =>
      holder(walk, { kind: "oas:Parameter", value: item, at: [...at, "parameters", i], scope: "request" }),
    )
}

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"]

const operation = (walk: Walk, value: unknown, at: JsonPath): void => {
  parameters(walk, value, at)
  const body = memberOf(value, "requestBody")
  if (!isRef(body)) media(walk, body, [...at, "requestBody"], "request")
  for (const [code, item] of entries(value, "responses")) response(walk, item, [...at, "responses", code])
  const inverted: Walk = { ...walk, inverted: !walk.inverted }
  for (const [name, callback] of entries(value, "callbacks"))
    for (const [expression, item] of entries({ callback }, "callback"))
      pathItem(inverted, item, [...at, "callbacks", name, expression])
}

const pathItem = (walk: Walk, value: unknown, at: JsonPath): void => {
  if (!isPlainObject(value)) return
  parameters(walk, value, at)
  for (const method of METHODS) if (isPlainObject(value[method])) operation(walk, value[method], [...at, method])
}

const components = (walk: Walk, root: JsonObject): void => {
  const at = ["components"]
  const value = memberOf(root, "components")
  for (const [name, s] of entries(value, "schemas")) addSchema(walk.table, s, [...at, "schemas", name])
  for (const [name, item] of entries(value, "parameters"))
    holder(walk, { kind: "oas:Parameter", value: item, at: [...at, "parameters", name], scope: "request" })
  for (const [name, item] of entries(value, "headers"))
    holder(walk, { kind: "oas:Header", value: item, at: [...at, "headers", name], scope: "response" })
  for (const [name, item] of entries(value, "requestBodies"))
    media(walk, item, [...at, "requestBodies", name], "request")
  for (const [name, item] of entries(value, "responses")) response(walk, item, [...at, "responses", name])
  for (const [name, item] of entries(value, "pathItems")) pathItem(walk, item, [...at, "pathItems", name])
}

/** The sites and schema positions of an OpenAPI document. */
export const openApiTable = (table: Table, root: JsonObject, version: ExampleVersion): void => {
  const walk: Walk = { table, version, inverted: false }
  for (const [path, item] of entries(root, "paths")) pathItem(walk, item, ["paths", path])
  for (const [name, item] of entries(root, "webhooks")) pathItem({ ...walk, inverted: true }, item, ["webhooks", name])
  for (const [name, s] of entries(root, "definitions")) addSchema(table, s, ["definitions", name])
  for (const [name, item] of entries(root, "parameters"))
    holder(walk, { kind: "oas:Parameter", value: item, at: ["parameters", name], scope: "request" })
  for (const [name, item] of entries(root, "responses")) response(walk, item, ["responses", name])
  components(walk, root)
}
