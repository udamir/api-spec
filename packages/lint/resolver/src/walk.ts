// Small walks over JSON data shared by the bundle and the inventory.

import { getProp, hasOwn, isObject, isObjectLike, type JsonPath, type Segment } from "@api-spec/lint-core"

/** An object with a string `$ref` member (json-ref-resolver's `hasRef`). */
export const isRef = (value: unknown): value is object => isObject(value) && typeof getProp(value, "$ref") === "string"

/** The `$ref` string of a reference node. */
export const refOf = (value: object): string => String(getProp(value, "$ref"))

/** Length of the longest prefix of `path` that exists in `data` (own members only). */
export const existingDepth = (data: unknown, path: JsonPath): number => {
  let node = data
  let depth = 0
  for (const segment of path) {
    if (!isObjectLike(node) || !hasOwn(node, segment)) return depth
    node = getProp(node, segment)
    depth++
  }
  return depth
}

/** Index of the last segment of `path` equal to `segment`, or -1. */
export const lastIndexOf = (path: JsonPath, segment: Segment): number => {
  for (let i = path.length - 1; i >= 0; i--) if (path[i] === segment) return i
  return -1
}
