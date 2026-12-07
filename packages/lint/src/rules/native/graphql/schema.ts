// The schema a GraphQL document builds, as graphql-eslint's schema-reading rules ask it (design chapter 16 §16.6.7):
// named types by name (the last definition wins, as graphql-js builds it), their kinds, merged fields (definition and
// extensions), root types and implementations; read from the adapter's syntax tree, once per document.

import type { GqlField, GqlNode, GqlTypeDefinition, GraphqlFacts } from "../../../core/index.ts"
import { nameOf, typeName } from "./names.ts"
import { interfacesOf, isTypeNode, outputFieldsOf } from "./nodes.ts"

/** The scalars every schema has. */
export const STANDARD_SCALARS: ReadonlySet<string> = new Set(["Int", "Float", "String", "Boolean", "ID"])

const KINDS = ["Object", "Interface", "InputObject", "Enum", "Union", "Scalar"] as const

/** graphql-eslint's `TYPES_KINDS`: the named type definitions. */
export const TYPE_DEFINITIONS: readonly string[] = KINDS.map((kind) => `${kind}TypeDefinition`)

export type TypeKind = (typeof KINDS)[number]

export interface SchemaView {
  /** The definition of a named type (undefined for a standard scalar or an unknown type). */
  definition(name: string): GqlTypeDefinition | undefined
  /** The kind of a named type: a standard scalar is a `Scalar`; undefined for an unknown type. */
  kind(name: string): TypeKind | undefined
  /** The fields of an object or interface type, its definition's then its extensions', in document order. */
  fields(name: string): readonly GqlField[]
  /** The definitions of the objects and interfaces that implement an interface. */
  implementations(name: string): readonly GqlTypeDefinition[]
  /** The root type names that exist (query, mutation, subscription order). */
  readonly rootNames: readonly string[]
}

const views = new WeakMap<GraphqlFacts, SchemaView>()

const definitionsOf = (facts: GraphqlFacts): Map<string, GqlTypeDefinition> => {
  const out = new Map<string, GqlTypeDefinition>()
  for (const node of facts.document.definitions)
    if (isTypeNode(node) && TYPE_DEFINITIONS.includes(node.kind)) out.set(nameOf(node), node)
  return out
}

/** Object and interface definitions and extensions by name, in document order. */
const membersOf = (facts: GraphqlFacts): Map<string, GqlTypeDefinition[]> => {
  const out = new Map<string, GqlTypeDefinition[]>()
  for (const node of facts.document.definitions)
    if (isTypeNode(node) && /^(Object|Interface)Type(Definition|Extension)$/.test(node.kind)) {
      const list = out.get(nameOf(node)) ?? []
      list.push(node)
      out.set(nameOf(node), list)
    }
  return out
}

/** The definitions of the objects and interfaces whose definition or an extension implements an interface. */
const implementors = (
  definitions: Map<string, GqlTypeDefinition>,
  members: Map<string, GqlTypeDefinition[]>,
  name: string,
): GqlTypeDefinition[] =>
  [...members].flatMap(([type, nodes]) => {
    const implementing = nodes.some((node) => interfacesOf(node).some((item) => typeName(item) === name))
    const definition = definitions.get(type)
    return implementing && definition !== undefined ? [definition] : []
  })

const build = (facts: GraphqlFacts): SchemaView => {
  const definitions = definitionsOf(facts)
  const members = membersOf(facts)
  const { query, mutation, subscription } = facts.roots
  return {
    definition: (name) => definitions.get(name),
    kind: (name) => {
      const node = definitions.get(name)
      if (node !== undefined) return KINDS.find((kind) => node.kind === `${kind}TypeDefinition`)
      return STANDARD_SCALARS.has(name) ? "Scalar" : undefined
    },
    fields: (name) => (members.get(name) ?? []).flatMap((node) => outputFieldsOf(node)),
    implementations: (name) => implementors(definitions, members, name),
    rootNames: [query, mutation, subscription].filter((item): item is string => item !== undefined),
  }
}

/** The schema view of a document (built once per document). */
export const schemaOf = (facts: GraphqlFacts): SchemaView => {
  let view = views.get(facts)
  if (view === undefined) views.set(facts, (view = build(facts)))
  return view
}

/** Nodes of several kinds, each kind in document order. */
export const nodesOf = (facts: GraphqlFacts, ...kinds: readonly string[]): GqlNode[] =>
  kinds.flatMap((kind) => facts.nodes(kind))
