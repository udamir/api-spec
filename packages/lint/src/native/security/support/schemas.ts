// Schemas as the input-validation rules read them: the types a schema allows, whether it is on the request side of the
// API, and the schema of a parameter.

import { getObject, getProp, isObject, isString, type NodeView } from "../../../core/index.ts"
import { resolveLocal } from "./refs.ts"

/** The kinds that carry JSON Schema validation keywords: schemas, and Swagger 2.0's non-body parameters and items. */
export const SCHEMA_KINDS: readonly string[] = ["oas:Schema", "oas:Parameter", "oas:Items"]

/** The types a schema names in `type` (a string, or from OpenAPI 3.1 a list); empty without one. */
export const typesOf = (schema: unknown): readonly string[] => {
  const type = getProp(schema, "type")
  if (isString(type)) return [type]
  return Array.isArray(type) ? type.filter(isString) : []
}

/** The schema allows the type. */
export const allows = (schema: unknown, type: string): boolean => typesOf(schema).includes(type)

/** The schema has the member (its value may be anything but undefined). */
export const has = (schema: unknown, member: string): boolean => getProp(schema, member) !== undefined

/** The schema lists its values (`enum`, or from OpenAPI 3.1 `const`): every value is known in advance. */
export const isEnumerated = (schema: unknown): boolean => has(schema, "enum") || has(schema, "const")

/** The node takes input of the API: it is on the request side (parameters and request bodies). */
export const isRequestSide = (node: NodeView): boolean => node.scope === "request"

/**
 * The schema of a parameter: OpenAPI 3.x `schema`, else the schema of its first `content` entry; a Swagger 2.0
 * parameter that is not in the body is its own schema. Local references are followed.
 */
export const parameterSchema = (root: unknown, parameter: unknown): unknown => {
  const schema = getProp(parameter, "schema")
  if (schema !== undefined) return resolveLocal(root, schema)
  const content = getObject(parameter, "content")
  if (content === undefined) return parameter
  const media = Object.values(content).find((entry) => isObject(entry) && has(entry, "schema"))
  return resolveLocal(root, getProp(media, "schema"))
}
