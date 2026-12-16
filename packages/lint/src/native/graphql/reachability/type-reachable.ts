// `type-reachable`: every named type the document defines can be reached from a root operation type (GraphQL
// specification, 3.3 Schema): through the types of fields, arguments and input fields, the interfaces a type
// implements, the members of a union, and the object and interface types that implement a reachable interface (a
// selection reaches them through a fragment on the interface). The types the arguments of directive definitions use
// are reachable too: requests use them in directives. A schema without root types is not checked.

import { defineNativeRule } from "../../catalog/define.ts"
import { loadModules } from "../sdl/modules.ts"
import { onSchema } from "../sdl/rule.ts"
import type { GqlTypeDefinition } from "../../../core/index.ts"
import { argumentsOf, namedTypeOf, reportAt, ROOT_OPERATIONS, type NamedType, type SchemaView } from "../sdl/schema.ts"

type Edges = Map<string, Set<string>>

const addEdge = (edges: Edges, from: string, to: string): void => {
  const set = edges.get(from)
  if (set === undefined) edges.set(from, new Set([to]))
  else set.add(to)
}

/** Adds the edges of one type definition or extension: field, argument and member types, both ways for interfaces. */
const addTypeEdges = (edges: Edges, name: string, node: GqlTypeDefinition): void => {
  for (const field of node.fields ?? []) {
    addEdge(edges, name, namedTypeOf(field.type))
    for (const arg of argumentsOf(field) ?? []) addEdge(edges, name, namedTypeOf(arg.type))
  }
  for (const member of node.types ?? []) addEdge(edges, name, namedTypeOf(member))
  for (const implemented of node.interfaces ?? []) {
    addEdge(edges, name, namedTypeOf(implemented))
    addEdge(edges, namedTypeOf(implemented), name)
  }
}

/** The names of the types each type leads to (its fields' and arguments' types, interfaces, union members). */
const edgesOf = (schema: SchemaView): Edges => {
  const edges: Edges = new Map()
  for (const type of schema.types.values())
    for (const node of [...type.definitions, ...type.extensions]) addTypeEdges(edges, type.name, node)
  return edges
}

/** The names of the types reachable from the root types and the directive definitions. */
const reachable = (schema: SchemaView, roots: readonly string[]): Set<string> => {
  const edges = edgesOf(schema)
  const seen = new Set<string>(roots)
  for (const directive of schema.directives)
    for (const arg of directive.arguments ?? []) seen.add(namedTypeOf(arg.type))
  const queue = [...seen]
  for (let name = queue.pop(); name !== undefined; name = queue.pop())
    for (const next of edges.get(name) ?? []) {
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(next)
    }
  return seen
}

export const typeReachable = defineNativeRule({
  id: "type-reachable",
  category: "design",
  families: ["graphapi"],
  load: loadModules,
  recommended: true,
  summary: "Every type can be reached from a root operation type",
  rule: {
    messages: { unreachable: 'Type "{type}" cannot be reached from a root type' },
    ...onSchema((schema, ctx) => {
      const roots = ROOT_OPERATIONS.flatMap((operation) => schema.roots[operation] ?? [])
      if (roots.length === 0) return
      const seen = reachable(schema, roots)
      const unreached: NamedType[] = [...schema.types.values()].filter((type) => !seen.has(type.name))
      for (const type of unreached)
        for (const definition of type.definitions)
          reportAt(ctx, schema, definition, ctx.message("unreachable", { type: type.name }))
    }),
  },
  examples: [
    {
      kind: "invalid",
      document: "type Query {\n  user: User\n}\n\ntype User {\n  name: String\n}\n\ntype Order {\n  id: ID!\n}\n",
      messages: ['Type "Order" cannot be reached from a root type'],
    },
    {
      kind: "valid",
      document:
        "type Query {\n  node: Node\n}\n\ninterface Node {\n  id: ID!\n}\n\ntype User implements Node {\n  id: ID!\n}\n",
    },
  ],
})
