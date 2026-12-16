// Schemas composed with `allOf`, `anyOf` and `oneOf`: their branches with local references followed, and the
// properties a schema and its branches define.

import { isPlainObject, type JsonObject } from "../../../core/index.ts"
import { resolveLocal } from "../../common/support/resolve.ts"

/** The applicators whose branches compose a schema. */
export const COMPOSITIONS = ["allOf", "anyOf", "oneOf"] as const

/** The branches of a composition keyword that are (or refer to) schema objects. */
export const branchesOf = (root: unknown, schema: JsonObject, keyword: string): JsonObject[] => {
  const list = schema[keyword]
  if (!Array.isArray(list)) return []
  return list.flatMap((branch) => {
    const resolved = resolveLocal(root, branch)
    return isPlainObject(resolved) ? [resolved] : []
  })
}

/**
 * The property names the schema defines in `properties`, with those of its composed branches and of the schema its
 * `$ref` names beside them (references followed, each schema once); none for a value that is no schema object.
 */
export const definedProperties = (
  root: unknown,
  schema: unknown,
  names = new Set<string>(),
  seen = new Set<object>(),
): Set<string> => {
  if (!isPlainObject(schema) || seen.has(schema)) return names
  seen.add(schema)
  const properties = schema["properties"]
  if (isPlainObject(properties)) for (const name of Object.keys(properties)) names.add(name)
  for (const keyword of COMPOSITIONS)
    for (const branch of branchesOf(root, schema, keyword)) definedProperties(root, branch, names, seen)
  if (typeof schema["$ref"] === "string") definedProperties(root, resolveLocal(root, schema), names, seen)
  return names
}

/** The names of the schema's `required` list that are strings. */
export const requiredNames = (schema: JsonObject): string[] => {
  const required = schema["required"]
  return Array.isArray(required) ? required.filter((name) => typeof name === "string") : []
}
