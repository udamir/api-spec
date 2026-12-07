// The syntax tree's nodes as the GraphQL rules read them (design chapter 16 §16.6.7): kind guards and typed member
// lists over the adapter's facts, so no rule asserts a node's type.

import type {
  GqlDescription,
  GqlDirective,
  GqlDirectiveDefinition,
  GqlField,
  GqlInputValue,
  GqlName,
  GqlNamed,
  GqlNode,
  GqlType,
  GqlTypeDefinition,
  GqlValue,
  GraphqlFacts,
} from "../../../core/index.ts"

/** A member of an object (undefined for anything else). */
export const member = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (Reflect.get(value, key) as unknown) : undefined

/** The kind of a node (undefined for a value that is no node). */
const kindOf = (value: unknown): string | undefined => {
  const kind = member(value, "kind")
  return typeof kind === "string" ? kind : undefined
}

/** True for a node of the syntax tree. */
export const isNode = (value: unknown): value is GqlNode => kindOf(value) !== undefined

const TYPE_NODES = new Set(
  ["Object", "Interface", "InputObject", "Enum", "Union", "Scalar"].flatMap((kind) => [
    `${kind}TypeDefinition`,
    `${kind}TypeExtension`,
  ]),
)

/** A named type definition or extension. */
export const isTypeNode = (value: unknown): value is GqlTypeDefinition => TYPE_NODES.has(kindOf(value) ?? "")

export const isField = (value: unknown): value is GqlField => kindOf(value) === "FieldDefinition"

export const isInputValue = (value: unknown): value is GqlInputValue => kindOf(value) === "InputValueDefinition"

export const isDirective = (value: unknown): value is GqlDirective => kindOf(value) === "Directive"

export const isDirectiveDefinition = (value: unknown): value is GqlDirectiveDefinition =>
  kindOf(value) === "DirectiveDefinition"

export const isStringValue = (value: unknown): value is GqlDescription => kindOf(value) === "StringValue"

export const isName = (value: unknown): value is GqlName => kindOf(value) === "Name"

export const isValue = (value: unknown): value is GqlValue => isNode(value)

export const isTypeReference = (value: unknown): value is GqlType =>
  ["NamedType", "ListType", "NonNullType"].includes(kindOf(value) ?? "")

/** A node with a name (a definition, a member, a directive or argument usage). */
export const isNamed = (value: unknown): value is GqlNamed => isName(member(value, "name"))

/** The nodes of a member list that pass a guard (none when the node has no such list). */
export const listOf = <T extends GqlNode>(node: unknown, key: string, is: (value: unknown) => value is T): T[] => {
  const list = member(node, key)
  return Array.isArray(list) ? list.filter(is) : []
}

/** The nodes of some kinds that pass a guard, each kind in document order. */
export const nodesWhere = <T extends GqlNode>(
  facts: GraphqlFacts,
  is: (value: unknown) => value is T,
  ...kinds: readonly string[]
): T[] => kinds.flatMap((kind) => facts.nodes(kind)).filter(is)

const isFieldLike = (value: unknown): value is GqlField | GqlInputValue => isField(value) || isInputValue(value)

/** The fields of a definition or extension: object and interface fields, input object fields. */
export const fieldsOf = (node: GqlNode): (GqlField | GqlInputValue)[] => listOf(node, "fields", isFieldLike)

/** The object and interface fields of a definition or extension. */
export const outputFieldsOf = (node: GqlNode): GqlField[] => listOf(node, "fields", isField)

/** The values of an enum definition or extension. */
export const valuesOf = (node: GqlNode): GqlNamed[] => listOf(node, "values", isNamed)

/** The interfaces a definition or extension implements. */
export const interfacesOf = (node: GqlNode): GqlType[] => listOf(node, "interfaces", isTypeReference)

/** The argument definitions of a field or a directive definition. */
export const argumentDefinitionsOf = (node: GqlNode): GqlInputValue[] => listOf(node, "arguments", isInputValue)

/** The arguments of a field, a directive definition or a directive usage. */
export const argumentsOf = (node: GqlNode): GqlNamed[] => listOf(node, "arguments", isNamed)

/** The node a node is written in (the document for the document itself). */
export const parentOf = (facts: GraphqlFacts, node: GqlNode): GqlNode => facts.parent(node) ?? facts.document
