// How graphql-eslint names nodes in its messages (`displayNodeName`, `getNodeName`), and the syntax-tree helpers the
// GraphQL rules share: type names, values, kinds (design chapter 16 §16.6.7).

import type { GqlName, GqlNode, GqlObjectField, GqlType, GqlValue, GraphqlFacts } from "../../../core/index.ts"
import { isName, isValue, listOf, member, parentOf } from "./nodes.ts"

const isObjectField = (value: unknown): value is GqlObjectField => isValue(member(value, "value"))

const DISPLAY: Readonly<Record<string, string>> = {
  Argument: "argument",
  DirectiveDefinition: "directive",
  Directive: "directive",
  EnumTypeDefinition: "enum",
  EnumTypeExtension: "enum",
  EnumValueDefinition: "enum value",
  FieldDefinition: "field",
  InputObjectTypeDefinition: "input",
  InputObjectTypeExtension: "input",
  InputValueDefinition: "input value",
  InterfaceTypeDefinition: "interface",
  InterfaceTypeExtension: "interface",
  NamedType: "named type",
  ObjectTypeDefinition: "type",
  ObjectTypeExtension: "type",
  OperationTypeDefinition: "operation type",
  ScalarTypeDefinition: "scalar",
  ScalarTypeExtension: "scalar",
  SchemaDefinition: "schema",
  SchemaExtension: "schema",
  UnionTypeDefinition: "union",
  UnionTypeExtension: "union",
}

/** A node's name (`""` for a node without one). */
export const nameOf = (node: GqlNode | undefined): string => {
  const name = member(node, "name")
  return isName(name) ? name.value : ""
}

/** graphql-eslint's `displayNodeName`: `type "User"`, `field "id"`. */
export const displayNodeName = (node: GqlNode): string => {
  return `${DISPLAY[node.kind] ?? "undefined"} "${nameOf(node)}"`
}

const OWN_NAME = new Set([
  "ObjectTypeDefinition",
  "ObjectTypeExtension",
  "InterfaceTypeDefinition",
  "EnumTypeDefinition",
  "ScalarTypeDefinition",
  "InputObjectTypeDefinition",
  "UnionTypeDefinition",
  "DirectiveDefinition",
])

const MEMBERS = new Set(["FieldDefinition", "InputValueDefinition", "EnumValueDefinition"])

/** graphql-eslint's `getNodeName`: definitions by name, members with their parent, others `""`. */
export const getNodeName = (facts: GraphqlFacts, node: GqlNode | undefined): string => {
  if (node === undefined) return ""
  if (OWN_NAME.has(node.kind)) return displayNodeName(node)
  if (!MEMBERS.has(node.kind)) return ""
  return `${displayNodeName(node)} in ${displayNodeName(parentOf(facts, node))}`
}

/** The name of the named type a type reference wraps (graphql-eslint's `getTypeName`). */
export const typeName = (type: GqlType | undefined): string => {
  if (type === undefined) return ""
  return type.kind === "NamedType" ? type.name.value : typeName(type.type)
}

/** The `Name` of the named type a type reference wraps. */
export const namedType = (type: GqlType): GqlName => (type.kind === "NamedType" ? type.name : namedType(type.type))

/** graphql-js's `valueFromASTUntyped` (variables are undefined). */
export const valueOf = (value: GqlValue): unknown => {
  switch (value.kind) {
    case "IntValue":
      return Number.parseInt(String(value.value), 10)
    case "FloatValue":
      return Number.parseFloat(String(value.value))
    case "NullValue":
      return null
    case "ListValue":
      return listOf(value, "values", isValue).map(valueOf)
    case "ObjectValue":
      return Object.fromEntries(
        listOf(value, "fields", isObjectField).map((field) => [field.name.value, valueOf(field.value)]),
      )
    default:
      return value.value
  }
}

/**
 * A graphql-js kind in lower-case words (`SchemaDefinition` → `schema definition`), as graphql-eslint writes kinds
 * with `lodash.lowercase`.
 */
export const lowerWords = (kind: string): string => kind.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()

/** The string with its first character in upper case. */
export const capitalized = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** `Intl.ListFormat`'s disjunction in English (graphql-eslint's `englishJoinWords`): `a, b, or c`. */
export const englishJoin = (words: readonly string[]): string =>
  new Intl.ListFormat("en-US", { type: "disjunction" }).format(words)
