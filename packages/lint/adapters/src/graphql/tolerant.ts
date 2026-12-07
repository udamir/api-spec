// Tolerant conversion of an SDL schema (design chapter 16 §16.6.7, stage TG): graphql-js builds no schema that names a
// type it does not define, so each such type is defined as a scalar for the build (an empty object type for a default
// root name) and its component removed from the GraphAPI document afterwards; references to it stay as written
// (dangling `$ref`s), and the source facts list it, so `known-type-names` reports it while every other rule still sees
// the schema. Uses the graphql-js module the adapter loaded (`visit`, `Kind`).

import { isPlainObject } from "@api-spec/lint-core"
import type * as Graphql from "graphql"
import type { DefinitionNode, DocumentNode, OperationTypeNode } from "graphql"
import type { RootGroups } from "./facts.ts"

/** What tolerance needs of graphql-js. */
export type GraphqlTools = Pick<typeof Graphql, "visit" | "Kind" | "isTypeDefinitionNode">

/** The scalars every schema has. */
const STANDARD = new Set(["Int", "Float", "String", "Boolean", "ID"])

/** The default root type names: a stub of one of them is an object type, which graphql-js can make a root. */
const ROOT_NAMES = new Set(["Query", "Mutation", "Subscription"])

/** The types the document references and does not define, in first-reference order. */
export const unknownTypes = (graphql: GraphqlTools, document: DocumentNode): string[] => {
  const defined = new Set<string>()
  for (const definition of document.definitions)
    if (graphql.isTypeDefinitionNode(definition)) defined.add(definition.name.value)
  const named = new Set<string>()
  graphql.visit(document, {
    NamedType(node) {
      named.add(node.name.value)
    },
  })
  return [...named].filter((name) => !defined.has(name) && !STANDARD.has(name))
}

/** A stub definition of an unknown type. */
const stub = (graphql: GraphqlTools, value: string): DefinitionNode => {
  const name = { kind: graphql.Kind.NAME, value } as const
  return ROOT_NAMES.has(value)
    ? { kind: graphql.Kind.OBJECT_TYPE_DEFINITION, name }
    : { kind: graphql.Kind.SCALAR_TYPE_DEFINITION, name }
}

/** The document with a stub definition for each unknown type. */
export const withStubs = (graphql: GraphqlTools, document: DocumentNode, unknown: readonly string[]): DocumentNode =>
  unknown.length === 0
    ? document
    : { ...document, definitions: [...document.definitions, ...unknown.map((value) => stub(graphql, value))] }

/** A copy of the syntax tree without directive usages (directive definitions kept). */
export const withoutDirectiveUsages = (graphql: GraphqlTools, document: DocumentNode): DocumentNode =>
  graphql.visit(document, { Directive: () => null })

const GROUPS: Readonly<Record<OperationTypeNode, string>> = {
  query: "queries",
  mutation: "mutations",
  subscription: "subscriptions",
}

/**
 * The root operation types of a document whose schema graphql-js does not build: the operation types of its schema
 * definitions and extensions, else the object types named `Query`, `Mutation` and `Subscription`.
 */
export const astRoots = (document: DocumentNode): Map<string, readonly [string, string]> => {
  const roots = new Map<string, readonly [string, string]>()
  for (const definition of document.definitions)
    if ("operationTypes" in definition)
      for (const { operation, type } of definition.operationTypes ?? [])
        roots.set(type.name.value, [operation, GROUPS[operation]])
  if (roots.size > 0) return roots
  const named = new Set(document.definitions.map((definition) => ("name" in definition ? definition.name?.value : "")))
  for (const [operation, group] of Object.entries(GROUPS)) {
    const name = `${operation.charAt(0).toUpperCase()}${operation.slice(1)}`
    if (named.has(name)) roots.set(name, [operation, group])
  }
  return roots
}

/** The GraphAPI document without the components of the stub types. */
export const withoutStubs = (data: unknown, unknown: readonly string[]): unknown => {
  const components = isPlainObject(data) ? data["components"] : undefined
  if (unknown.length === 0 || !isPlainObject(components)) return data
  for (const group of ["scalars", "objects"]) {
    const members = components[group]
    if (!isPlainObject(members)) continue
    for (const name of unknown) Reflect.deleteProperty(members, name)
    if (Object.keys(members).length === 0) Reflect.deleteProperty(components, group)
  }
  if (Object.keys(components).length === 0 && isPlainObject(data)) Reflect.deleteProperty(data, "components")
  return data
}

export type { RootGroups }
