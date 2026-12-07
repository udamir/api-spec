// Where each position of a GraphAPI document is written in its SDL (design chapter 16 §16.3.2, stage T6): the ranges
// of graphql-js's AST nodes by the GraphAPI path gqlapi 0.6 gives them (root fields under `queries`, `mutations` and
// `subscriptions`; named types under `components/<group>`; fields `methods`, input fields `properties`, enum values
// `values`, arguments `args`), with their descriptions, directive usages and type references. A type's own range is its
// definition's; members added by `extend` are located in the extension.

import { LineMap, toPointer, type JsonPath, type Range } from "@api-spec/lint-core"
import type {
  ASTNode,
  DefinitionNode,
  DirectiveDefinitionNode,
  DocumentNode,
  EnumValueDefinitionNode,
  FieldDefinitionNode,
  InputValueDefinitionNode,
  ListTypeNode,
  NonNullTypeNode,
  StringValueNode,
  TypeNode,
} from "graphql"

/** Root operation type name → its GraphAPI group (`Query` → `queries`). */
export type RootGroups = ReadonlyMap<string, readonly [root: string, group: string]>

/** The ranges of a document's positions by JSON pointer. */
export type GraphqlLocations = ReadonlyMap<string, Range>

/** The GraphAPI component group of each named type definition and extension. */
const GROUPS: Readonly<Record<string, string>> = {
  ObjectTypeDefinition: "objects",
  ObjectTypeExtension: "objects",
  InterfaceTypeDefinition: "interfaces",
  InterfaceTypeExtension: "interfaces",
  InputObjectTypeDefinition: "inputObjects",
  InputObjectTypeExtension: "inputObjects",
  EnumTypeDefinition: "enums",
  EnumTypeExtension: "enums",
  UnionTypeDefinition: "unions",
  UnionTypeExtension: "unions",
  ScalarTypeDefinition: "scalars",
  ScalarTypeExtension: "scalars",
}

/** A node with a range, and maybe a description and directive usages. */
interface Located {
  readonly loc?: ASTNode["loc"]
}

interface Described extends Located {
  readonly description?: StringValueNode | undefined
  readonly directives?: readonly (Located & { readonly name: { readonly value: string } })[] | undefined
}

/** An optional list of the AST (graphql-js's parser always gives one; hand-built nodes may not). */
const listOf = <T>(list: readonly T[] | undefined): readonly T[] => list ?? []

/** A node's kind as text (graphql-js types it as its `Kind` enum). */
const kindOf = (node: { readonly kind: string }): string => node.kind

const isField = (node: FieldDefinitionNode | InputValueDefinitionNode): node is FieldDefinitionNode =>
  kindOf(node) === "FieldDefinition"

const isList = (node: TypeNode): node is ListTypeNode => kindOf(node) === "ListType"

const isNonNull = (node: TypeNode): node is NonNullTypeNode => kindOf(node) === "NonNullType"

const isExtension = (definition: DefinitionNode): boolean => kindOf(definition).endsWith("Extension")

const isDirective = (definition: DefinitionNode): definition is DirectiveDefinitionNode =>
  kindOf(definition) === "DirectiveDefinition"

class Collector {
  readonly out = new Map<string, Range>()
  readonly lines: LineMap

  constructor(text: string) {
    this.lines = new LineMap(text, "any")
  }

  /** The node's range at a path, unless the path has one already (a definition before its extensions). */
  put(path: JsonPath, node: { readonly loc?: ASTNode["loc"] } | undefined): void {
    const loc = node?.loc
    const pointer = toPointer(path)
    if (loc !== undefined && !this.out.has(pointer)) this.out.set(pointer, this.lines.range(loc.start, loc.end))
  }

  /** An element, its description and its directive usages. */
  element(path: JsonPath, node: Described): void {
    this.put(path, node)
    this.put([...path, "description"], node.description)
    const directives = listOf(node.directives)
    directives.forEach((directive, i) => {
      this.put([...path, "directives", i], directive)
      if (directive.name.value === "deprecated") this.put([...path, "deprecation"], directive)
    })
  }

  /** A type reference written flat at a position (`$ref`, `type`, `items`, nested for lists). */
  type(path: JsonPath, node: TypeNode): void {
    const named = isNonNull(node) ? node.type : node
    if (isList(named)) {
      this.put([...path, "type"], named)
      this.type([...path, "items"], named.type)
      return
    }
    this.put([...path, "$ref"], named)
    this.put([...path, "type"], named)
  }

  args(path: JsonPath, args: readonly InputValueDefinitionNode[] | undefined): void {
    for (const arg of listOf(args)) this.input([...path, "args", arg.name.value], arg)
  }

  input(path: JsonPath, node: InputValueDefinitionNode): void {
    this.element(path, node)
    this.type(path, node.type)
    this.put([...path, "default"], node.defaultValue)
  }

  field(path: JsonPath, node: FieldDefinitionNode): void {
    this.element(path, node)
    this.type(path, node.type)
    this.args(path, node.arguments)
  }

  value(path: JsonPath, node: EnumValueDefinitionNode): void {
    this.element(path, node)
  }
}

/** The fields of a named type definition or extension at its path: `methods`, or `properties` of an input object. */
const fields = (collector: Collector, path: JsonPath, definition: DefinitionNode): void => {
  for (const field of listOf<FieldDefinitionNode | InputValueDefinitionNode>(
    "fields" in definition ? definition.fields : undefined,
  )) {
    const name = field.name.value
    if (isField(field)) collector.field([...path, "methods", name], field)
    else collector.input([...path, "properties", name], field)
  }
}

/** The members of a named type definition or extension at its path. */
const members = (collector: Collector, path: JsonPath, definition: DefinitionNode): void => {
  fields(collector, path, definition)
  const values = listOf("values" in definition ? definition.values : undefined)
  for (const value of values) collector.value([...path, "values", value.name.value], value)
  const interfaces = listOf("interfaces" in definition ? definition.interfaces : undefined)
  interfaces.forEach((item, i) => collector.put([...path, "interfaces", i], item))
  const types = listOf("types" in definition ? definition.types : undefined)
  types.forEach((item, i) => collector.put([...path, "oneOf", i], item))
}

/** A root operation type: its fields are the group's operations, its description and directives `rootTypes/<root>`. */
const rootType = (collector: Collector, root: readonly [string, string], definition: DefinitionNode): void => {
  const [kind, group] = root
  collector.element(["rootTypes", kind], definition)
  for (const field of listOf<FieldDefinitionNode | InputValueDefinitionNode>(
    "fields" in definition ? definition.fields : undefined,
  ))
    if (isField(field)) collector.field([group, field.name.value], field)
}

const definitionAt = (collector: Collector, roots: RootGroups, definition: DefinitionNode): void => {
  if (isDirective(definition)) {
    const path = ["components", "directives", definition.name.value]
    collector.element(path, definition)
    collector.args(path, definition.arguments)
    return
  }
  const kind = kindOf(definition)
  if (kind === "SchemaDefinition" || kind === "SchemaExtension") {
    collector.element([], definition)
    return
  }
  const group = GROUPS[kind]
  if (group === undefined || !("name" in definition) || definition.name === undefined) return
  const root = roots.get(definition.name.value)
  if (root !== undefined) {
    rootType(collector, root, definition)
    return
  }
  const path = ["components", group, definition.name.value]
  collector.element(path, definition)
  members(collector, path, definition)
}

/** The ranges of the positions of a GraphAPI document built from `document` (the root: the whole text). */
export const graphqlLocations = (text: string, document: DocumentNode, roots: RootGroups): GraphqlLocations => {
  const collector = new Collector(text)
  collector.out.set("", collector.lines.range(0, text.length))
  for (const definition of document.definitions)
    if (!isExtension(definition)) definitionAt(collector, roots, definition)
  for (const definition of document.definitions) if (isExtension(definition)) definitionAt(collector, roots, definition)
  return collector.out
}
