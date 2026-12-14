// Spectral's path and value printing (`@stoplight/spectral-runtime` and `@stoplight/json` helpers the runner uses).

import { isObjectLike, isPlainObject, pathToPointer, type JsonPath, type Segment } from "../core/index.ts"

/** `@stoplight/json` `decodePointerFragment`: `~1` → `/`, then `~0` → `~` (most segments have no `~`: one scan). */
export const decodePointerFragment = (text: string): string =>
  text.includes("~") ? text.replaceAll("~1", "/").replaceAll("~0", "~") : text

/** spectral-runtime `decodeSegmentFragment`: every segment becomes a string. */
export const decodeSegment = (segment: Segment): string =>
  typeof segment === "string" ? decodePointerFragment(segment) : String(segment)

/** A path with every segment decoded (`decodeSegment`): the path itself when no segment changes. */
export const decodePath = (path: JsonPath): JsonPath => {
  for (const segment of path) if (typeof segment !== "string" || segment.includes("~")) return path.map(decodeSegment)
  return path
}

/** spectral-runtime `printPath(path, PrintStyle.EscapedPointer)`: `#/paths/~1pets/get`. */
export const escapedPointer = (path: JsonPath): string => pathToPointer(path.map(decodeSegment))

/** Objects and functions (what lodash's `isObject` accepts, as Spectral's runner checks values). */
const isLodashObject = (value: unknown): value is object => isObjectLike(value) || typeof value === "function"

const constructorName = (value: object): string | undefined => {
  if (!("constructor" in value)) return undefined
  const constructor: unknown = Reflect.get(value, "constructor")
  const name: unknown = isLodashObject(constructor) ? Reflect.get(constructor, "name") : undefined
  return typeof name === "string" ? name : undefined
}

/** spectral-runtime `printValue`. */
export const printValue = (value: unknown): string => {
  if (value === undefined) return "undefined"
  if (isLodashObject(value)) {
    if (Array.isArray(value)) return "Array[]"
    if (value instanceof RegExp) return value.source
    const name = isPlainObject(value) ? undefined : constructorName(value)
    return name ?? "Object{}"
  }
  return JSON.stringify(value) ?? "undefined"
}

/** spectral-runtime `getClosestJsonPath`: the longest prefix of `path` that exists (`in`, so inherited members too). */
export const closestPath = (data: unknown, path: JsonPath): Segment[] => {
  const out: Segment[] = []
  let node = data
  for (const segment of path) {
    if (!isLodashObject(node) || !(segment in node)) break
    out.push(segment)
    node = Reflect.get(node, segment)
  }
  return out
}

const member = (node: unknown, segment: Segment): unknown => {
  if (isLodashObject(node)) return Reflect.get(node, segment)
  if (node === null || node === undefined) return undefined
  const boxed: object = new Object(node)
  return Reflect.get(boxed, segment)
}

/**
 * The value at a path (Spectral reads it with lodash 4.18.1's `get`; reproduced, written independently, checked
 * against it): inherited members and members of primitives included, `undefined` below `null` and `undefined`.
 */
export const lodashGet = (data: unknown, path: JsonPath): unknown => {
  let node = data
  for (const segment of path) node = member(node, segment)
  return node
}
