// The built-in site table for AsyncAPI 2.x/3.x, Arazzo 1.x and GraphAPI 1.0 documents (OpenAPI: table.ts), and the
// entry that picks the walk by version.

import { isObject, isPlainObject, type JsonObject, type JsonPath } from "../../core/base.ts"
import { addSchema, addSite, entries, memberOf, openApiTable, type Table } from "./openapi.ts"
import type { ExampleSite, ExampleVersion, SchemaPosition } from "../types.ts"

const message = (table: Table, value: unknown, at: JsonPath): void => {
  if (!isPlainObject(value) || typeof value["$ref"] === "string") return
  const variants = value["oneOf"]
  if (Array.isArray(variants)) {
    variants.forEach((item: unknown, i) => message(table, item, [...at, "oneOf", i]))
    return
  }
  addSite(table, { kind: "asyncapi:Message", value, at, scope: null })
  addSchema(table, value["headers"], [...at, "headers"])
  const payload = value["payload"]
  // a 3.x multi-format payload holds its schema in `schema`
  if (isPlainObject(payload) && typeof payload["schemaFormat"] === "string" && isObject(payload["schema"]))
    addSchema(table, payload["schema"], [...at, "payload", "schema"])
  else addSchema(table, payload, [...at, "payload"])
}

const asyncApiChannels = (table: Table, root: JsonObject): void => {
  for (const [name, channel] of entries(root, "channels")) {
    const at = ["channels", name]
    for (const [key, parameter] of entries(channel, "parameters"))
      addSchema(table, memberOf(parameter, "schema"), [...at, "parameters", key, "schema"])
    for (const [key, item] of entries(channel, "messages")) message(table, item, [...at, "messages", key])
    for (const operation of ["subscribe", "publish"]) {
      const value = memberOf(channel, operation)
      message(table, memberOf(value, "message"), [...at, operation, "message"])
    }
  }
}

const asyncApiTable = (table: Table, root: JsonObject): void => {
  asyncApiChannels(table, root)
  const components = memberOf(root, "components")
  for (const [name, item] of entries(components, "schemas")) addSchema(table, item, ["components", "schemas", name])
  for (const [name, item] of entries(components, "messages")) message(table, item, ["components", "messages", name])
}

const arazzoTable = (table: Table, root: JsonObject): void => {
  const workflows = root["workflows"]
  if (Array.isArray(workflows))
    workflows.forEach((workflow: unknown, i) =>
      addSchema(table, memberOf(workflow, "inputs"), ["workflows", i, "inputs"]),
    )
  for (const [name, item] of entries(memberOf(root, "components"), "inputs"))
    addSchema(table, item, ["components", "inputs", name])
}

/** A GraphAPI argument or input field (its `$ref` names its type: the site is not a reference). */
const graphSite = (table: Table, kind: "gql:Argument" | "gql:InputField", value: unknown, at: JsonPath): void => {
  if (isPlainObject(value)) table.sites.push({ kind, value, at, scope: null })
}

const argumentsOf = (table: Table, owner: unknown, at: JsonPath): void => {
  for (const [name, item] of entries(owner, "args")) graphSite(table, "gql:Argument", item, [...at, "args", name])
}

const graphApiTable = (table: Table, root: JsonObject): void => {
  for (const section of ["queries", "mutations", "subscriptions"])
    for (const [name, item] of entries(root, section)) argumentsOf(table, item, [section, name])
  const components = memberOf(root, "components")
  for (const kind of ["objects", "interfaces"])
    for (const [name, type] of entries(components, kind))
      for (const [field, item] of entries(type, "methods"))
        argumentsOf(table, item, ["components", kind, name, "methods", field])
  for (const [name, type] of entries(components, "inputObjects"))
    for (const [field, item] of entries(type, "properties"))
      graphSite(table, "gql:InputField", item, ["components", "inputObjects", name, "properties", field])
  for (const [name, item] of entries(components, "directives"))
    argumentsOf(table, item, ["components", "directives", name])
}

const FAMILY = {
  oas2: "oas",
  oas3_0: "oas",
  oas3_1: "oas",
  oas3_2: "oas",
  async2: "asyncapi",
  async3: "asyncapi",
  arazzo1: "arazzo",
  graphapi1: "oas",
} as const

/** The sites and schema positions of a document, in document order of the walk. */
export const tableOf = (root: unknown, version: ExampleVersion): Table => {
  const table: Table = { sites: [], schemas: [], seen: new Set(), family: FAMILY[version] }
  if (!isPlainObject(root)) return table
  if (version === "async2" || version === "async3") asyncApiTable(table, root)
  else if (version === "arazzo1") arazzoTable(table, root)
  else if (version === "graphapi1") graphApiTable(table, root)
  else openApiTable(table, root, version)
  return table
}

/** The sites of a document that hold examples (the built-in site table). */
export const exampleSites = (root: unknown, version: ExampleVersion): readonly ExampleSite[] =>
  tableOf(root, version).sites

/** The schema positions of a document (the default of `ExampleValidatorOptions.schemas`). */
export const schemaPositions = (root: unknown, version: ExampleVersion): readonly SchemaPosition[] =>
  tableOf(root, version).schemas
