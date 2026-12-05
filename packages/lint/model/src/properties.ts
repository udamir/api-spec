// Canonical properties (04 §4.1, R-19): one accessor per fact, with a defined value domain per property. A property
// a format or kind does not have is `undefined`.

import { getProp, getString, hasOwn, isObject } from "@aspec/lint-core"
import type { Node } from "./node.ts"

/** What property getters need from the model. */
export interface PropertyContext {
  /** Read `summary` when `description` is absent (an option; off by default). */
  readonly summaryFallback: boolean
  /** The value of a local reference (`#/...`), undefined when it does not resolve. */
  resolveRef(ref: string): unknown
}

/** Normalized types of the canonical `type` property. */
export type CanonicalType =
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "object"
  | "array"
  | "enum"
  | "message"
  | "bytes"

type Getter = (ctx: PropertyContext, node: Node) => unknown

const JSON_TYPES: Readonly<Record<string, CanonicalType>> = {
  string: "string",
  integer: "integer",
  number: "number",
  boolean: "boolean",
  object: "object",
  array: "array",
  file: "bytes",
}

const PROTO_TYPES: Readonly<Record<string, CanonicalType>> = {
  int32: "integer",
  int64: "integer",
  uint32: "integer",
  uint64: "integer",
  sint32: "integer",
  sint64: "integer",
  fixed32: "integer",
  fixed64: "integer",
  sfixed32: "integer",
  sfixed64: "integer",
  float: "number",
  double: "number",
  bool: "boolean",
  string: "string",
  bytes: "bytes",
  array: "array",
  object: "object",
}

const PACKAGE_VERSION = /^v\d+(?:(?:alpha|beta)\d*|p\d+(?:alpha|beta)\d*|test.*)?$/

const keyName = (node: Node): string | undefined => (typeof node.key === "string" ? node.key : undefined)

const shortName = (node: Node): string => {
  const key = String(node.key)
  return key.slice(key.lastIndexOf(".") + 1)
}

const NAMES: Readonly<Record<string, Getter>> = {
  none: () => undefined,
  key: (_ctx, node) => keyName(node),
  member: (_ctx, node) => getString(node.value, "name"),
  operationId: (_ctx, node) => getString(node.value, "operationId"),
  workflowId: (_ctx, node) => getString(node.value, "workflowId"),
  stepId: (_ctx, node) => getString(node.value, "stepId"),
  infoTitle: (_ctx, node) => getString(getProp(node.value, "info"), "title"),
  message: (_ctx, node) => getString(node.value, "name") ?? getString(node.value, "messageId") ?? keyName(node),
  protoTitle: (_ctx, node) => getString(node.value, "title") ?? shortName(node),
  value: (_ctx, node) => (typeof node.value === "string" ? node.value : undefined),
}

const name: Getter = (ctx, node) => NAMES[node.rule.name]?.(ctx, node)

const description: Getter = (ctx, node) => {
  const holder = node.rule.name === "infoTitle" ? getProp(node.value, "info") : node.value
  const text = getString(holder, "description")
  return text === undefined && ctx.summaryFallback ? getString(holder, "summary") : text
}

const deprecated: Getter = (_ctx, node) => {
  if (!node.rule.deprecatable) return undefined
  if (node.family !== "protoapi") return getProp(node.value, "deprecated") === true
  return (
    (isObject(node.value) && hasOwn(node.value, "deprecation")) ||
    getProp(getProp(node.value, "options"), "deprecated") === true
  )
}

const REQUIRED: Readonly<Record<string, Getter>> = {
  none: () => undefined,
  member: (_ctx, node) => getProp(node.value, "required") === true,
  proto: (_ctx, node) => getProp(node.value, "presence") === "required" || getProp(node.value, "required") === true,
  parentList: (_ctx, node) => {
    const list = getProp(node.parentNode?.value, "required")
    return Array.isArray(list) && list.includes(node.key)
  },
}

const required: Getter = (ctx, node) => REQUIRED[node.rule.required]?.(ctx, node)

const jsonType = (type: unknown, format: unknown): CanonicalType | undefined => {
  if (typeof type !== "string") return undefined
  if (type === "string" && (format === "byte" || format === "binary")) return "bytes"
  return JSON_TYPES[type]
}

const typeArray = (types: readonly unknown[], format: unknown): CanonicalType | undefined => {
  const concrete = types.filter((type) => type !== "null")
  return concrete.length === 1 ? jsonType(concrete[0], format) : undefined
}

/** The normalized type of a JSON Schema object. */
export const schemaType = (schema: unknown): CanonicalType | undefined => {
  if (!isObject(schema) || typeof schema["$ref"] === "string") return undefined
  if (Array.isArray(schema["enum"])) return "enum"
  const type = schema["type"]
  const format = schema["format"]
  if (Array.isArray(type)) return typeArray(type, format)
  if (type !== undefined) return jsonType(type, format)
  if (schema["properties"] !== undefined) return "object"
  return schema["items"] !== undefined || schema["prefixItems"] !== undefined ? "array" : undefined
}

const deref = (ctx: PropertyContext, value: unknown): unknown => {
  const ref = getString(value, "$ref")
  return ref === undefined ? value : ctx.resolveRef(ref)
}

/** The schema of a parameter or header: its `schema` (3.x, 2.0 body), else the object itself (2.0). */
const parameterSchema = (ctx: PropertyContext, value: unknown): unknown => {
  const schema = getProp(value, "schema")
  return schema === undefined ? value : deref(ctx, schema)
}

/** The normalized type of a ProtoAPI field (or a repeated item, map value). */
export const protoFieldType = (field: unknown): CanonicalType | undefined => {
  const ref = getString(field, "$ref")
  if (ref !== undefined) return ref.startsWith("#/components/enums/") ? "enum" : "message"
  const type = getString(field, "type")
  return type === undefined ? undefined : PROTO_TYPES[type]
}

const literalType = (value: unknown): CanonicalType | undefined => {
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number"
  if (typeof value === "string" || typeof value === "boolean") return typeof value === "string" ? "string" : "boolean"
  return undefined
}

const TYPES: Readonly<Record<string, Getter>> = {
  none: () => undefined,
  schema: (_ctx, node) => schemaType(node.value),
  parameter: (ctx, node) => schemaType(parameterSchema(ctx, node.value)),
  message: () => "message",
  enum: () => "enum",
  protoField: (_ctx, node) => protoFieldType(node.value),
  protoMethodMessage: () => "message",
  literal: (_ctx, node) => literalType(node.value),
}

const type: Getter = (ctx, node) => TYPES[node.rule.type]?.(ctx, node)

const writtenType: Getter = (_ctx, node) => getProp(node.value, "type") ?? getString(node.value, "$ref")

const RAW_TYPES: Readonly<Record<string, Getter>> = {
  none: () => undefined,
  parameter: (ctx, node) => getProp(parameterSchema(ctx, node.value), "type"),
  protoMethodMessage: (_ctx, node) => getString(getProp(node.value, "schema"), "$ref"),
  literal: (_ctx, node) => typeof node.value,
  schema: writtenType,
  message: writtenType,
  enum: writtenType,
  protoField: writtenType,
}

const rawType: Getter = (ctx, node) => RAW_TYPES[node.rule.type]?.(ctx, node)

/** The version suffix of a protobuf package (`v1`, `v1beta1`, `v2p1alpha`), or null. */
export const packageVersion = (pkg: unknown): string | null => {
  if (typeof pkg !== "string") return null
  const last = pkg.slice(pkg.lastIndexOf(".") + 1)
  return PACKAGE_VERSION.test(last) ? last : null
}

const protoDocumentVersion = (value: unknown): string | null => {
  const files = getProp(value, "files")
  if (!isObject(files)) return null
  for (const file of Object.values(files)) {
    if (getProp(file, "bundled") === true) continue
    const version = packageVersion(getProp(file, "package"))
    if (version !== null) return version
  }
  return null
}

const version: Getter = (_ctx, node) => {
  if (node.rule.name === "infoTitle") return getString(getProp(node.value, "info"), "version") ?? null
  if (node.kind === "proto:Document") return protoDocumentVersion(node.value)
  return node.kind === "proto:File" ? packageVersion(getProp(node.value, "package")) : undefined
}

export const GETTERS: ReadonlyMap<string, Getter> = new Map<string, Getter>([
  ["name", name],
  ["description", description],
  ["deprecated", deprecated],
  ["required", required],
  ["type", type],
  ["rawType", rawType],
  ["version", version],
])
