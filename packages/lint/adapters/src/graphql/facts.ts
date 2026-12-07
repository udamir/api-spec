// The source facts of a GraphQL SDL document (design chapter 16 §16.6.7, TR-42, stage TG): the syntax tree graphql-js
// parsed, indexed once on first use (nodes by kind in document order, parents, children for range lookups, the
// GraphAPI path each node belongs to) and graphql-js's SDL validation rules run on demand. Rules read them through
// `RuleContext.adapterFacts("graphapi")`; the conversion to GraphAPI loses what they hold (extensions, duplicates, `#`
// comments, description style, definition order, token positions).

import type {
  GqlDocument,
  GqlNode,
  GqlRoots,
  GqlToken,
  GqlValidationError,
  GraphqlFacts,
  JsonPath,
} from "@api-spec/lint-core"

/** Root operation type name → its GraphAPI group (`Query` → `queries`). */
export type RootGroups = ReadonlyMap<string, readonly [root: string, group: string]>

/** graphql-js's SDL validation of a document with one rule (`validateSDL(document, null, [rule])`). */
export type SdlValidator = (rule: string) => readonly GqlValidationError[]

/** The GraphAPI component group of each named type definition and extension kind. */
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

const EMPTY: readonly GqlNode[] = []
const ROOT: JsonPath = []

/** A member of an object (undefined for anything else). */
const member = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (Reflect.get(value, key) as unknown) : undefined

const isNode = (value: unknown): value is GqlNode => typeof member(value, "kind") === "string"

/** A node's name (`""` without one). */
const nameOf = (node: GqlNode): string => {
  const value = member(member(node, "name"), "value")
  return typeof value === "string" ? value : ""
}

/**
 * The child nodes of a node, in source order: graphql-js creates each node's members in the order they are written
 * (the `loc` member holds tokens, not nodes).
 */
const childrenOf = (node: GqlNode): GqlNode[] => {
  const out: GqlNode[] = []
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc") continue
    if (Array.isArray(value)) out.push(...value.filter(isNode))
    else if (isNode(value)) out.push(value)
  }
  return out
}

class Index {
  readonly byKind = new Map<string, GqlNode[]>()
  readonly parents = new Map<GqlNode, GqlNode>()
  readonly paths = new Map<GqlNode, JsonPath>()
  readonly roots: RootGroups

  constructor(document: GqlDocument, roots: RootGroups) {
    this.roots = roots
    this.add(document, undefined)
  }

  private add(node: GqlNode, parent: GqlNode | undefined): void {
    const list = this.byKind.get(node.kind)
    if (list === undefined) this.byKind.set(node.kind, [node])
    else list.push(node)
    if (parent !== undefined) this.parents.set(node, parent)
    const path = this.ownPath(node, parent)
    if (path !== undefined) this.paths.set(node, path)
    for (const child of childrenOf(node)) this.add(child, node)
  }

  /** The GraphAPI path of a definition or member (undefined for other nodes). */
  private ownPath(node: GqlNode, parent: GqlNode | undefined): JsonPath | undefined {
    const name = nameOf(node)
    if (name === "" || parent === undefined) return undefined
    if (node.kind === "DirectiveDefinition") return ["components", "directives", name]
    const group = GROUPS[node.kind]
    if (group !== undefined) return this.roots.has(name) ? ROOT : ["components", group, name]
    return this.memberPath(node, parent, name)
  }

  private memberPath(node: GqlNode, parent: GqlNode, name: string): JsonPath | undefined {
    const above = this.paths.get(parent)
    if (above === undefined) return undefined
    if (node.kind === "EnumValueDefinition") return [...above, "values", name]
    if (node.kind === "FieldDefinition") {
      const root = this.roots.get(nameOf(parent))
      return root === undefined ? [...above, "methods", name] : [root[1], name]
    }
    if (node.kind !== "InputValueDefinition") return undefined
    return parent.kind.startsWith("InputObjectType") ? [...above, "properties", name] : [...above, "args", name]
  }
}

/** The deepest node of `node`'s subtree whose range holds `offset`. */
const deepestAt = (node: GqlNode, offset: number): GqlNode => {
  for (const child of childrenOf(node)) {
    const loc = child.loc
    if (loc !== undefined && loc.start <= offset && offset < loc.end) return deepestAt(child, offset)
  }
  return node
}

export interface FactsInput {
  readonly text: string
  readonly document: GqlDocument
  readonly roots: RootGroups
  readonly unknownTypes: readonly string[]
  readonly validate: SdlValidator
}

/** The tokens of a document, from its start-of-file token. */
const tokenList = (document: GqlDocument): GqlToken[] => {
  const out: GqlToken[] = []
  // the parser locates the document
  /* v8 ignore next */
  for (let token = document.loc?.startToken ?? null; token !== null; token = token.next) out.push(token)
  return out
}

/** The root operation type names by operation. */
const rootNames = (roots: RootGroups): GqlRoots => {
  const out: Record<string, string> = {}
  for (const [name, [root]] of roots) out[root] = name
  return out
}

/** The facts of a document; the index is built on the first call that needs it. */
export const graphqlFacts = (input: FactsInput): GraphqlFacts => {
  let built: Index | undefined
  const index = (): Index => (built ??= new Index(input.document, input.roots))
  const validated = new Map<string, readonly GqlValidationError[]>()
  let tokens: readonly GqlToken[] | undefined
  return {
    text: input.text,
    document: input.document,
    roots: rootNames(input.roots),
    unknownTypes: input.unknownTypes,
    tokens: () => (tokens ??= tokenList(input.document)),
    nodes: (kind) => index().byKind.get(kind) ?? EMPTY,
    parent: (node) => index().parents.get(node),
    pathOf: (node) => {
      const { paths, parents } = index()
      for (let at: GqlNode | undefined = node; at !== undefined; at = parents.get(at)) {
        const path = paths.get(at)
        if (path !== undefined) return path
      }
      return ROOT
    },
    nodeAt: (offset) => {
      const loc = input.document.loc
      return loc === undefined || offset < loc.start || offset >= loc.end
        ? undefined
        : deepestAt(input.document, offset)
    },
    validate: (rule) => {
      let errors = validated.get(rule)
      if (errors === undefined) validated.set(rule, (errors = input.validate(rule)))
      return errors
    },
  }
}
