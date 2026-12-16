// The schema view the GraphQL rules read: the syntax tree of the schema's SDL, its named types with their definitions
// and extensions, its root operation types, and the GraphAPI path of every node (where a result is reported).
//
// The syntax tree is the one the document was parsed into when the input is SDL (the adapter's facts), so results
// point at the written name tokens; a GraphAPI document written as JSON or YAML is printed as SDL and parsed, and its
// results carry paths only (the engine locates them in the document).

import { LineMap } from "../../../core/index.ts"
import type {
  GqlDirectiveDefinition,
  GqlDocument,
  GqlField,
  GqlInputValue,
  GqlNode,
  GqlSchemaDefinition,
  GqlType,
  GqlTypeDefinition,
  JsonPath,
  Options,
  Range,
  RuleContext,
} from "../../../core/index.ts"
import { MODULES } from "./modules.ts"

/** The kinds of named types, as the GraphAPI document groups them. */
export type TypeGroup = "objects" | "interfaces" | "unions" | "scalars" | "enums" | "inputObjects"

/** The root operations (GraphQL specification, 3.3.1 Root Operation Types). */
export type RootOperation = "query" | "mutation" | "subscription"

export const ROOT_OPERATIONS: readonly RootOperation[] = ["query", "mutation", "subscription"]

/** The default name of each root operation type (used when the document has no schema definition). */
export const DEFAULT_ROOT_NAMES: Readonly<Record<RootOperation, string>> = {
  query: "Query",
  mutation: "Mutation",
  subscription: "Subscription",
}

/** The GraphAPI group of each root operation's fields. */
const ROOT_GROUPS: Readonly<Record<RootOperation, string>> = {
  query: "queries",
  mutation: "mutations",
  subscription: "subscriptions",
}

/** A named type of the schema: its group, its definitions and its extensions in document order. */
export interface NamedType {
  readonly name: string
  readonly group: TypeGroup
  readonly definitions: readonly GqlTypeDefinition[]
  readonly extensions: readonly GqlTypeDefinition[]
  /** The root operation the type is the root type of (undefined for other types). */
  readonly root: RootOperation | undefined
}

/** A type definition or extension with its named type. */
export interface TypeEntry {
  readonly type: NamedType
  readonly node: GqlTypeDefinition
}

/** The schema of a document, as the rules read it. */
export interface SchemaView {
  readonly document: GqlDocument
  /** The named types by name, in the order their first definition or extension is written. */
  readonly types: ReadonlyMap<string, NamedType>
  /** Every type definition and extension with its named type, in document order. */
  readonly entries: readonly TypeEntry[]
  /** The directive definitions, in document order. */
  readonly directives: readonly GqlDirectiveDefinition[]
  /** The root operation type names. */
  readonly roots: Readonly<Partial<Record<RootOperation, string>>>
  /** The GraphAPI path of a node (of the closest node above it that has one; the root for others). */
  pathOf(node: GqlNode): JsonPath
  /** The range a result about a node names: its name token, else the node (undefined without the SDL text). */
  rangeOf(node: GqlNode): Range | undefined
}

const GROUPS: Readonly<Record<string, TypeGroup>> = {
  ObjectTypeDefinition: "objects",
  ObjectTypeExtension: "objects",
  InterfaceTypeDefinition: "interfaces",
  InterfaceTypeExtension: "interfaces",
  UnionTypeDefinition: "unions",
  UnionTypeExtension: "unions",
  ScalarTypeDefinition: "scalars",
  ScalarTypeExtension: "scalars",
  EnumTypeDefinition: "enums",
  EnumTypeExtension: "enums",
  InputObjectTypeDefinition: "inputObjects",
  InputObjectTypeExtension: "inputObjects",
}

/** True for a type definition or extension. */
export const isTypeNode = (node: GqlNode): node is GqlTypeDefinition => GROUPS[node.kind] !== undefined

/** True for a directive definition. */
export const isDirectiveDefinition = (node: GqlNode): node is GqlDirectiveDefinition =>
  node.kind === "DirectiveDefinition"

/** True for a schema definition or extension. */
export const isSchemaNode = (node: GqlNode): node is GqlSchemaDefinition =>
  node.kind === "SchemaDefinition" || node.kind === "SchemaExtension"

/** The arguments of a field (undefined for an input field). */
export const argumentsOf = (field: GqlField | GqlInputValue): readonly GqlInputValue[] | undefined =>
  "arguments" in field ? field.arguments : undefined

/** The name a type reference names, through lists and non-null markers. */
export const namedTypeOf = (type: GqlType): string =>
  type.kind === "NamedType" ? type.name.value : namedTypeOf(type.type)

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

const isNode = (value: unknown): value is GqlNode => isObject(value) && typeof value["kind"] === "string"

/** The root operation types: the schema definition's and extensions' operation types, else the default names. */
const rootsOf = (document: GqlDocument, names: ReadonlySet<string>): Partial<Record<RootOperation, string>> => {
  const roots: Partial<Record<RootOperation, string>> = {}
  const schemas = document.definitions.filter(isSchemaNode)
  const operations = schemas.flatMap((schema) => schema.operationTypes ?? [])
  for (const root of ROOT_OPERATIONS) {
    // the first operation type of each root operation counts (a second one is invalid)
    const operation = operations.find((item) => item.operation === root)
    if (operation !== undefined) roots[root] = namedTypeOf(operation.type)
  }
  if (schemas.length === 0)
    for (const operation of ROOT_OPERATIONS)
      if (names.has(DEFAULT_ROOT_NAMES[operation])) roots[operation] = DEFAULT_ROOT_NAMES[operation]
  return roots
}

/** A named type while its definitions and extensions are collected. */
interface CollectedType extends NamedType {
  readonly definitions: GqlTypeDefinition[]
  readonly extensions: GqlTypeDefinition[]
}

/** The type definitions and extensions in document order with their named types, which they collect. */
const typeEntriesOf = (document: GqlDocument, roots: Partial<Record<RootOperation, string>>): TypeEntry[] => {
  const rootOf = new Map<string, RootOperation>()
  for (const operation of ROOT_OPERATIONS) {
    const name = roots[operation]
    if (name !== undefined && !rootOf.has(name)) rootOf.set(name, operation)
  }
  const types = new Map<string, CollectedType>()
  const entries: TypeEntry[] = []
  for (const node of document.definitions) {
    const group = GROUPS[node.kind]
    if (group === undefined || !isTypeNode(node)) continue
    const name = node.name.value
    let type = types.get(name)
    if (type === undefined)
      types.set(name, (type = { name, group, definitions: [], extensions: [], root: rootOf.get(name) }))
    ;(node.kind.endsWith("Extension") ? type.extensions : type.definitions).push(node)
    entries.push({ type, node })
  }
  return entries
}

/** Gives `node` and every node below it that has no path yet the path `path`. */
const mark = (paths: Map<GqlNode, JsonPath>, node: GqlNode, path: JsonPath): void => {
  if (paths.has(node)) return
  paths.set(node, path)
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc") continue
    if (Array.isArray(value)) {
      for (const item of (value as unknown[]).filter(isNode)) mark(paths, item, path)
    } else if (isNode(value)) mark(paths, value, path)
  }
}

/** Marks a type's fields (with their arguments) and enum values below the type's path, then the type. */
const markType = (paths: Map<GqlNode, JsonPath>, node: GqlTypeDefinition, type: NamedType): void => {
  const base = type.root === undefined ? ["components", type.group, type.name] : []
  const members = type.group === "inputObjects" ? "properties" : "methods"
  for (const field of node.fields ?? []) {
    const name = field.name.value
    const at = type.root === undefined ? [...base, members, name] : [ROOT_GROUPS[type.root], name]
    for (const arg of argumentsOf(field) ?? []) mark(paths, arg, [...at, "args", arg.name.value])
    mark(paths, field, at)
  }
  for (const value of node.values ?? []) mark(paths, value, [...base, "values", value.name.value])
  mark(paths, node, base)
}

/**
 * The GraphAPI path of every node: a root type's fields are the operations of its group (`queries/user`), other types
 * are components (`components/objects/User/methods/id`, `.../inputObjects/In/properties/a`, `.../enums/E/values/A`),
 * arguments are below their field or directive (`args/id`); every other node has the path of the closest one above.
 */
const pathsOf = (document: GqlDocument, entries: readonly TypeEntry[]): Map<GqlNode, JsonPath> => {
  const paths = new Map<GqlNode, JsonPath>()
  for (const { node, type } of entries) markType(paths, node, type)
  for (const definition of document.definitions) {
    if (!isDirectiveDefinition(definition)) {
      mark(paths, definition, [])
      continue
    }
    const base = ["components", "directives", definition.name.value]
    for (const arg of definition.arguments ?? []) mark(paths, arg, [...base, "args", arg.name.value])
    mark(paths, definition, base)
  }
  return paths
}

/** The node a range names: the node's name, else the node. */
const namedNode = (node: GqlNode): GqlNode => {
  const name: unknown = Reflect.get(node, "name")
  return isNode(name) ? name : node
}

/** The view of a parsed SDL document; `text` is the SDL the node locations point into (absent: no ranges). */
export const viewOf = (document: GqlDocument, text: string | undefined): SchemaView => {
  const names = new Set(document.definitions.filter(isTypeNode).map((node) => node.name.value))
  const roots = rootsOf(document, names)
  const entries = typeEntriesOf(document, roots)
  const types = new Map(entries.map(({ type }) => [type.name, type]))
  const paths = pathsOf(document, entries)
  const lines = text === undefined ? undefined : new LineMap(text)
  return {
    document,
    types,
    entries,
    directives: document.definitions.filter(isDirectiveDefinition),
    roots,
    pathOf: (node) => [...(paths.get(node) ?? [])],
    rangeOf(node) {
      const loc = namedNode(node).loc
      return lines === undefined || loc === undefined ? undefined : lines.range(loc.start, loc.end)
    },
  }
}

/** The SDL of a GraphAPI document written as JSON or YAML (undefined when it prints or parses to nothing). */
const printedDocument = (data: unknown): GqlDocument | undefined => {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the printer checks the shape and throws on others
    const text = MODULES.printSchema(data as Parameters<typeof MODULES.printSchema>[0])
    return text.trim() === "" ? undefined : MODULES.parse(text)
  } catch {
    return undefined
  }
}

const VIEWS = new WeakMap<object, SchemaView | null>()

/**
 * The schema view of the document a rule runs on (`root` is the document's data): built once per document and shared
 * by every GraphQL rule of the run; undefined when the document holds no schema (an SDL syntax error, an empty or
 * unprintable GraphAPI document).
 */
export const schemaOf = <S, O extends Options>(root: unknown, ctx: RuleContext<S, O>): SchemaView | undefined => {
  const facts = ctx.adapterFacts?.("graphapi")
  const key = facts ?? root
  if (!isObject(key)) return undefined
  let view = VIEWS.get(key)
  if (view === undefined) {
    const document = facts === undefined ? printedDocument(root) : facts.document
    view = document === undefined ? null : viewOf(document, facts?.text)
    VIEWS.set(key, view)
  }
  return view ?? undefined
}

/** Reports a problem at a node of the schema: its GraphAPI path, and its name token's range when the SDL is known. */
export const reportAt = <S, O extends Options>(
  ctx: RuleContext<S, O>,
  schema: SchemaView,
  node: GqlNode,
  message: string,
): void => {
  const range = schema.rangeOf(node)
  ctx.report({ message, at: schema.pathOf(node), ...(range === undefined ? {} : { range }) })
}
