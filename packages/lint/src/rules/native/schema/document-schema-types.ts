// The type trees of Redocly's `struct` (Redocly CLI 2.87.0 `packages/core/src/types/index.ts`, MIT, see NOTICE): node
// types with their declared properties, catch-all and item types, required members, and the scalar schemas of their
// fields; `normalizeTypes` links the type names of one version's tree to its types, as Redocly's does.

import { isPlainObject } from "../../../core/index.ts"

/** The JSON types a scalar field can name. */
export type ScalarTypeName = "string" | "boolean" | "number" | "integer" | "object" | "array"

/** A field that is not a node of the tree: its JSON type, allowed values, pattern, lower bound. */
export interface ScalarSchema {
  readonly name?: never
  readonly type?: ScalarTypeName
  readonly items?: ScalarSchema
  readonly enum?: readonly string[]
  readonly pattern?: RegExp
  readonly isExample?: boolean
  /** False: a `$ref` written in the field is a value, not a reference. */
  readonly resolvable?: boolean
  /** The field is a string naming a node of this type (a discriminator mapping value): walked as a `$ref`. */
  readonly directResolveAs?: string
  readonly minimum?: number
  readonly additionalProperties?: ScalarSchema
}

/** A field's type: a type name, a node type, a scalar schema, `null` (anything, not checked) or undefined (none). */
export type PropType = string | NodeType | ScalarSchema | null | undefined
/** A field type chosen by the field's value and key. */
export type ResolveTypeFn = (value: unknown, key: string) => PropType

/** A node type as written. */
export interface NodeType {
  readonly name?: string
  readonly properties: Readonly<Record<string, PropType | ResolveTypeFn>>
  readonly additionalProperties?: PropType | ResolveTypeFn
  readonly items?: PropType | ResolveTypeFn
  readonly minItems?: number
  readonly required?: readonly string[] | ((value: unknown, key: string | number | undefined) => readonly string[])
  readonly requiredOneOf?: readonly string[]
  readonly allowed?: (value: unknown) => readonly string[] | undefined
  readonly extensionsPrefix?: string
}

/** A scalar schema after normalization: `directResolveAs` names its node type. */
export interface NormalizedScalarSchema extends Omit<ScalarSchema, "directResolveAs"> {
  readonly directResolveAs?: NormalizedNodeType
}

export type NormalizedPropType = NormalizedNodeType | NormalizedScalarSchema | null | undefined
export type NormalizedResolveTypeFn = (value: unknown, key: string) => NormalizedPropType

/** A node type of a version's tree: named, its type names replaced by the types. */
export interface NormalizedNodeType {
  readonly name: string
  readonly properties: Readonly<Record<string, NormalizedPropType | NormalizedResolveTypeFn>>
  readonly additionalProperties?: NormalizedPropType | NormalizedResolveTypeFn
  readonly items?: NormalizedPropType | NormalizedResolveTypeFn
  readonly minItems?: number
  readonly required?: NodeType["required"]
  readonly requiredOneOf?: readonly string[]
  readonly allowed?: NodeType["allowed"]
  readonly extensionsPrefix?: string
}

/** A version's tree as written: node types by name. */
export type TypeTree = Readonly<Record<string, NodeType>>

/** A list of `typeName` nodes. */
export const listOf = (
  typeName: string,
  options: { readonly name?: string; readonly minItems?: number } = {},
): NodeType => ({ name: `${typeName}List`, properties: {}, items: typeName, ...options })

/** A map of `typeName` nodes. */
export const mapOf = (typeName: string, options: { readonly extensionsPrefix?: string } = {}): NodeType => ({
  name: `${typeName}Map`,
  properties: {},
  additionalProperties: () => typeName,
  ...options,
})

/** What an unknown `x-` member is walked as: its members are not checked. */
export const SPEC_EXTENSION: NormalizedNodeType = {
  name: "SpecExtension",
  properties: {},
  additionalProperties: { resolvable: true },
}

/** A node type (named), not a scalar schema (a field type of a tree: an object literal, a scalar schema has no name). */
export const isNamedType = (type: unknown): type is NormalizedNodeType =>
  typeof type === "object" && type !== null && typeof (type as { readonly name?: unknown }).name === "string"

/** Redocly's `isMappingRef`: a discriminator mapping value written as a reference, not a schema name. */
export const isMappingRef = (value: string): boolean =>
  value.startsWith("#") || value.startsWith("data:") || value.includes("/") || /\.(ya?ml|json)$/i.test(value)

/** A boolean, else a node of `typeName` (`additionalProperties`, `items` in 3.1, ...). */
export const booleanOr =
  (typeName: string): ResolveTypeFn =>
  (value) =>
    typeof value === "boolean" ? { type: "boolean" } : typeName

/** A list of `typeName` nodes for an array, else one node (`items` before 3.1). */
export const listOr =
  (typeName: string): ResolveTypeFn =>
  (value) =>
    Array.isArray(value) ? listOf(typeName) : typeName

/** A Schema for an object, else the scalar (AsyncAPI binding fields that take either). */
export const schemaOr =
  (scalar: ScalarSchema): ResolveTypeFn =>
  (value) =>
    isPlainObject(value) ? "Schema" : scalar

/** A discriminator mapping value: a reference to a Schema, or a schema name. */
export const mappingValue: ResolveTypeFn = (value) =>
  typeof value === "string" && isMappingRef(value) ? { type: "string", directResolveAs: "Schema" } : { type: "string" }

/** AsyncAPI 3 payloads and headers: a Multi Format Schema Object when it has `schema`. */
export const multiFormat: ResolveTypeFn = (value) =>
  isPlainObject(value) && "schema" in value ? "MultiFormatSchema" : "Schema"

/** Member names, or a choice of them by another member's value. */
export type Members = readonly string[] | ((value: unknown) => readonly string[])

/** The members chosen by the string value of `member` (Redocly's `switch (value?.type)`), else `fallback`. */
export const byMember =
  (member: string, table: Readonly<Record<string, Members>>, fallback: Members) =>
  (value: unknown): readonly string[] => {
    const key: unknown = isPlainObject(value) ? value[member] : undefined
    const members = typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined
    const chosen = members ?? fallback
    return typeof chosen === "function" ? chosen(value) : chosen
  }

type Resolved = NormalizedPropType | NormalizedResolveTypeFn

/** A node type while its tree is linked. */
interface Linking {
  name: string
  properties: Record<string, Resolved>
  additionalProperties?: Resolved
  items?: Resolved
  minItems?: number
  required?: NodeType["required"]
  requiredOneOf?: readonly string[]
  allowed?: NodeType["allowed"]
  extensionsPrefix?: string
}

const isNodeType = (type: PropType): type is NodeType =>
  typeof type === "object" && type !== null && typeof type.name === "string"

/** Links the type names of a tree to its types (Redocly's `normalizeTypes`); every tree has `SpecExtension`. */
export const normalizeTypes = (types: TypeTree): Readonly<Record<string, NormalizedNodeType>> => {
  const normalized: Record<string, Linking> = {}
  const named = (name: string): Linking => {
    const type = Object.hasOwn(normalized, name) ? normalized[name] : undefined
    if (type === undefined) throw new Error(`Unknown type name found: ${name}`)
    return type
  }
  const resolveProp = (type: PropType): NormalizedPropType => {
    if (typeof type === "string") return named(type)
    if (isNodeType(type)) return link(shell(type, String(type.name)), type)
    if (type === null || type === undefined) return type
    const { directResolveAs, ...scalar } = type
    return directResolveAs === undefined ? scalar : { ...scalar, directResolveAs: named(directResolveAs) }
  }
  const resolveType = (type: PropType | ResolveTypeFn): Resolved =>
    typeof type === "function" ? (value, key) => resolveProp(type(value, key)) : resolveProp(type)
  const link = (node: Linking, type: NodeType): Linking => {
    node.properties = Object.fromEntries(Object.entries(type.properties).map(([key, prop]) => [key, resolveType(prop)]))
    if (type.additionalProperties !== undefined) node.additionalProperties = resolveType(type.additionalProperties)
    if (type.items !== undefined) node.items = resolveType(type.items)
    return node
  }
  for (const [name, type] of Object.entries(types)) normalized[name] = shell(type, name)
  for (const [name, type] of Object.entries(types)) link(named(name), type)
  return { ...normalized, SpecExtension: SPEC_EXTENSION }
}

/** A node type's own members, before its fields are linked. */
const shell = (type: NodeType, name: string): Linking => {
  const { properties: _properties, additionalProperties: _additional, items: _items, ...rest } = type
  return { ...rest, name, properties: {} }
}
