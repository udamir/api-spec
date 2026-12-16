// What the schema rules read of a schema object: its declared types (with OpenAPI 3.0 `nullable` and OpenAPI 2.0
// `x-nullable`), the JSON type of a value, and the visitors of every schema position of OpenAPI and AsyncAPI documents.

import type { JsonObject, NodeView, RuleContext, Visitor } from "../../../core/index.ts"
import { onObjects } from "../../common/support/visit.ts"

/** The JSON Schema type of a value (`integer` for a number without a fraction). */
export const jsonType = (value: unknown): string => {
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number"
  return typeof value
}

/** The types a schema declares (`type` as a string or a list of strings), null added by `nullable`; undefined: none. */
export const declaredTypes = (schema: JsonObject): Set<string> | undefined => {
  const type = schema["type"]
  const list =
    typeof type === "string" ? [type] : Array.isArray(type) ? type.filter((item) => typeof item === "string") : []
  if (list.length === 0) return undefined
  const types = new Set(list)
  if (schema["nullable"] === true || schema["x-nullable"] === true) types.add("null")
  return types
}

/** True when a value of the JSON type is allowed by the types (an integer is a number). */
export const typeAllows = (types: ReadonlySet<string>, type: string): boolean =>
  types.has(type) || (type === "integer" && types.has("number"))

/** The visitors of the schema kinds of OpenAPI and AsyncAPI documents (objects only). */
export const schemaKinds = <S>(
  visit: (schema: JsonObject, node: NodeView, ctx: RuleContext<S>) => void,
): Readonly<Record<string, Visitor<S>>> => {
  const visitor = onObjects(visit)
  return { "oas:Schema": visitor, "asyncapi:Schema": visitor }
}

/** An OpenAPI 3.1 document with one component schema given as YAML flow text, for the rules' examples. */
export const schemaDocument = (schema: string, version = "3.1.0"): string =>
  `openapi: ${version}\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n    Pet: ${schema}\n`
