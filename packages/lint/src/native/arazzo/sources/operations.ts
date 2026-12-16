// The operations of an OpenAPI description a source description loads: the `operationId`s of the operations of its
// paths and webhooks (path items written in place or as a local `$ref`), with the operations of their callbacks and
// OpenAPI 3.2 `additionalOperations`.

import { fromPointer, getPath, isPlainObject, type JsonObject } from "../../../core/index.ts"

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"]

/** True for an OpenAPI description (any version). */
export const isOpenApi = (document: unknown): document is JsonObject =>
  isPlainObject(document) && (typeof document["openapi"] === "string" || typeof document["swagger"] === "string")

/** A path item, or the target of its local `$ref`. */
const pathItem = (document: JsonObject, value: unknown): JsonObject | undefined => {
  const ref = isPlainObject(value) ? value["$ref"] : undefined
  const item = typeof ref === "string" && ref.startsWith("#") ? getPath(document, fromPointer(ref)) : value
  return isPlainObject(item) ? item : undefined
}

/** The operations of a path item: its methods and its `additionalOperations`. */
const operationsOf = (item: JsonObject): JsonObject[] => {
  const extra = item["additionalOperations"]
  return [...METHODS.map((method) => item[method]), ...(isPlainObject(extra) ? Object.values(extra) : [])].filter(
    (operation): operation is JsonObject => isPlainObject(operation),
  )
}

/** The path items of an operation's callbacks. */
const callbackItems = (operation: JsonObject): unknown[] => {
  const callbacks = operation["callbacks"]
  if (!isPlainObject(callbacks)) return []
  return Object.values(callbacks).flatMap((callback) => (isPlainObject(callback) ? Object.values(callback) : []))
}

/** Every `operationId` of an OpenAPI description. */
export const operationIds = (document: JsonObject): Set<string> => {
  const ids = new Set<string>()
  const seen = new Set<object>()
  const items: unknown[] = ["paths", "webhooks"].flatMap((key) => {
    const map = document[key]
    return isPlainObject(map) ? Object.values(map) : []
  })
  while (items.length > 0) {
    const item = pathItem(document, items.pop())
    if (item === undefined || seen.has(item)) continue
    seen.add(item)
    for (const operation of operationsOf(item)) {
      if (typeof operation["operationId"] === "string") ids.add(operation["operationId"])
      items.push(...callbackItems(operation))
    }
  }
  return ids
}
