// Subjects of a check: a canonical property (`property`), a raw member (`field`) or the node itself, with the path
// where the value is written, so results point at the written member (`operationId`, `info/title`, `x-sunset`) or, for
// a value named by a key, at the node.

import { getPath, isObject, type JsonPath, type ModelNode, type Segment } from "../../core/index.ts"
import type { Subject } from "./types.ts"

const NAME_MEMBERS: readonly JsonPath[] = [["operationId"], ["name"], ["messageId"], ["title"]]
const DESCRIPTION_MEMBERS: readonly JsonPath[] = [["description"], ["summary"]]
const DEPRECATED_MEMBERS: readonly JsonPath[] = [["deprecated"], ["deprecation"], ["options", "deprecated"]]
const REQUIRED_MEMBERS: readonly JsonPath[] = [["required"], ["presence"]]
const TYPE_MEMBERS: readonly JsonPath[] = [["type"], ["schema", "type"], ["$ref"]]

/** Where an absent name would be written. */
const ABSENT_NAMES: Readonly<Record<string, JsonPath>> = {
  "oas:Operation": ["operationId"],
  "asyncapi:Operation": ["operationId"],
  "oas:Parameter": ["name"],
  "oas:Tag": ["name"],
  "asyncapi:Tag": ["name"],
}

const API_MEMBERS: Readonly<Record<string, JsonPath>> = {
  name: ["info", "title"],
  description: ["info", "description"],
  version: ["info", "version"],
}

/** The first candidate path the value holds `expected` at (any value when `expected` is undefined). */
const writtenAt = (value: unknown, candidates: readonly JsonPath[], expected?: unknown): JsonPath | undefined =>
  candidates.find((path) => {
    const found = getPath(value, path)
    return found !== undefined && (expected === undefined || found === expected)
  })

type PathOf = (node: ModelNode, value: unknown) => JsonPath

const PATHS: Readonly<Record<string, PathOf>> = {
  name: (node, name) => {
    if (name === undefined) return ABSENT_NAMES[node.kind] ?? []
    return node.key === name ? [] : (writtenAt(node.value, NAME_MEMBERS, name) ?? [])
  },
  description: (node, text) =>
    text === undefined ? ["description"] : (writtenAt(node.value, DESCRIPTION_MEMBERS, text) ?? []),
  deprecated: (node) => writtenAt(node.value, DEPRECATED_MEMBERS) ?? [],
  required: (node) => writtenAt(node.value, REQUIRED_MEMBERS) ?? [],
  type: (node) => writtenAt(node.value, TYPE_MEMBERS) ?? [],
  rawType: (node) => writtenAt(node.value, TYPE_MEMBERS) ?? [],
  path: (node) => writtenAt(node.value, [["http", "path"]]) ?? [],
  method: (node) => writtenAt(node.value, [["http", "method"]]) ?? [],
}

/** Where a canonical property of a node is written, relative to the node (`[]`: the node itself or its key). */
export const propertyPath = (node: ModelNode, property: string, value: unknown): JsonPath => {
  if (node.canonical.includes("Api")) {
    const member = API_MEMBERS[property]
    if (member !== undefined) return member
  }
  return PATHS[property]?.(node, value) ?? []
}

/**
 * True when an undefined canonical property is absent from the node rather than not part of its format or kind: names
 * and types can always be written; descriptions on object nodes. The model gives the other properties a value wherever
 * the kind has them (`deprecated: false`, `required: false`), so undefined means "not applicable".
 */
const isAbsent = (node: ModelNode, property: string): boolean =>
  property === "name" ||
  property === "type" ||
  property === "rawType" ||
  (property === "description" && isObject(node.value))

/** The subject of `property` on a node, or `null` when the node's format or kind has no such property. */
export const propertySubject = (node: ModelNode, property: string, keys: boolean): Subject | null => {
  const value = node.get(property)
  if (value === undefined && !isAbsent(node, property)) return null
  const path = propertyPath(node, property, value)
  const raw = path.length === 0 ? node.value : getPath(node.value, path)
  return { value, path, atValue: raw === value, raw, keys }
}

/** A `field` as path segments: a JSON pointer (`/a/b`), `@key` (the node's key), or a dot path (`a.b`). */
export const fieldPath = (field: string): readonly Segment[] | "@key" => {
  if (field === "@key") return "@key"
  if (!field.startsWith("/")) return field.split(".")
  return field
    .slice(1)
    .split("/")
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"))
}

/** The subject of a raw member (`field`); `@key` is the node's key, written where the node is. */
export const fieldSubject = (node: ModelNode, path: readonly Segment[] | "@key", keys: boolean): Subject => {
  if (path === "@key") return { value: node.key, path: [], atValue: false, raw: node.key, keys }
  const value = getPath(node.value, path)
  return { value, path, atValue: true, raw: value, keys }
}

/** The node itself as the subject. */
export const nodeSubject = (node: ModelNode, keys: boolean): Subject => ({
  value: node.value,
  path: [],
  atValue: true,
  raw: node.value,
  keys,
})
