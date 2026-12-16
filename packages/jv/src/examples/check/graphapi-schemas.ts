// GraphAPI 1.0 (gqlapi) input types as JSON Schema 2020-12, so a `default` of an argument or input field validates
// like any example: built-in scalars as JSON types (`Int` a 32-bit integer, `ID` a string or an integer), custom
// scalars as any value, enums as their value names, input objects closed with their non-null fields without a default
// required, lists also accepting one item (GraphQL's input coercion), and `null` wherever the type is nullable. The
// converted document keeps every argument and input field at its path, so its pointers are the original's.

import { isPlainObject, type JsonObject, type JsonPath } from "../../core/base.ts"
import { entries, memberOf } from "../sites/openapi.ts"
import { tableOf } from "../sites/sites.ts"

type Schema = Record<string, unknown>

const INT = { type: "integer", minimum: -2_147_483_648, maximum: 2_147_483_647 }

const SCALARS: Readonly<Record<string, Schema>> = {
  Int: INT,
  Float: { type: "number" },
  String: { type: "string" },
  Boolean: { type: "boolean" },
  ID: { type: ["string", "integer"] },
}

/** The JSON Schema of a GraphAPI type node (an argument, an input field, a list's `items`). */
export const typeSchema = (node: unknown): Schema => {
  const base = baseSchema(node)
  return memberOf(node, "nonNull") === true ? base : nullable(base)
}

/** A schema that also accepts `null`: one more type of a typed schema, else a choice. */
const nullable = (base: Schema): Schema => {
  const type = base["type"]
  if (typeof type === "string") return { ...base, type: [type, "null"] }
  if (Array.isArray(type)) {
    const types: readonly unknown[] = type
    return { ...base, type: [...types, "null"] }
  }
  return Object.keys(base).length === 0 ? base : { anyOf: [base, { type: "null" }] }
}

const baseSchema = (node: unknown): Schema => {
  if (!isPlainObject(node)) return {}
  const ref = node["$ref"]
  if (typeof ref === "string") return { $ref: ref }
  const type = node["type"]
  if (type === "list") {
    const item = typeSchema(node["items"])
    return { anyOf: [{ type: "array", items: item }, item] }
  }
  return (typeof type === "string" && Object.hasOwn(SCALARS, type) ? SCALARS[type] : undefined) ?? {}
}

const enumSchema = (node: unknown): Schema => ({ enum: entries(node, "values").map(([name]) => name) })

const inputSchema = (node: unknown): Schema => {
  const properties: Schema = {}
  const required: string[] = []
  for (const [name, field] of entries(node, "properties")) {
    properties[name] = typeSchema(field)
    if (memberOf(field, "nonNull") === true && memberOf(field, "default") === undefined) required.push(name)
  }
  return { type: "object", properties, required, additionalProperties: false }
}

/** Sets `value` at `path` of `target`, creating the objects on the way. */
const setAt = (target: Schema, path: JsonPath, value: unknown): void => {
  let at = target
  for (const segment of path.slice(0, -1)) {
    const next = at[String(segment)]
    const object: Schema = isPlainObject(next) ? { ...next } : {}
    at[String(segment)] = object
    at = object
  }
  at[String(path.at(-1))] = value
}

/** The GraphAPI document as JSON Schemas at the paths of its arguments, input fields, enums and input objects. */
export const graphApiSchemas = (root: unknown): JsonObject => {
  const out: Schema = {}
  const components = memberOf(root, "components")
  for (const [name, node] of entries(components, "enums")) setAt(out, ["components", "enums", name], enumSchema(node))
  for (const [name, node] of entries(components, "inputObjects"))
    setAt(out, ["components", "inputObjects", name], inputSchema(node))
  for (const [name] of entries(components, "scalars")) setAt(out, ["components", "scalars", name], {})
  for (const site of tableOf(root, "graphapi1").sites) setAt(out, site.at, typeSchema(site.value))
  return out
}
