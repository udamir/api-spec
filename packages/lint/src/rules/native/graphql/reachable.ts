// graphql-eslint's `no-unreachable-types` (design chapter 16 §16.6.7, class X): the types and directives reachable from
// the schema definition and the root types (graphql-eslint's `getReachableTypes`: definitions only, interfaces through
// their implementations, directives that clients use with their argument types), compared with every definition and
// extension of the document.

import type { GqlDirectiveDefinition, GqlNode, GraphqlFacts } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { nodeRange } from "./locations.ts"
import { capitalized, lowerWords, nameOf, typeName } from "./names.ts"
import {
  argumentDefinitionsOf,
  isDirectiveDefinition,
  isNamed,
  isNode,
  isTypeReference,
  member,
  nodesWhere,
} from "./nodes.ts"
import { graphqlRule, noOptions } from "./rule.ts"
import { schemaOf } from "./schema.ts"

const COLLECTED = new Set([
  "InterfaceTypeDefinition",
  "ObjectTypeDefinition",
  "InputValueDefinition",
  "UnionTypeDefinition",
  "FieldDefinition",
  "Directive",
  "NamedType",
])

const REQUEST_LOCATIONS = new Set([
  "QUERY",
  "MUTATION",
  "SUBSCRIPTION",
  "FIELD",
  "FRAGMENT_DEFINITION",
  "FRAGMENT_SPREAD",
  "INLINE_FRAGMENT",
  "VARIABLE_DEFINITION",
])

/** The nodes of a subtree in graphql-js's visiting order (the node first). */
const subtree = (node: GqlNode, out: GqlNode[] = []): GqlNode[] => {
  out.push(node)
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc") continue
    const items: unknown[] = Array.isArray(value) ? value : [value]
    for (const item of items) if (isNode(item)) subtree(item, out)
  }
  return out
}

/** The name `getTypeName` gives a node: its type reference's, else its own. */
const collectedName = (node: GqlNode): string => {
  const type = member(node, "type")
  return isTypeReference(type) ? typeName(type) : nameOf(node)
}

/** The directive definitions by name (the last wins). */
const directivesOf = (facts: GraphqlFacts): Map<string, GqlDirectiveDefinition> =>
  new Map(
    facts
      .nodes("DirectiveDefinition")
      .filter(isDirectiveDefinition)
      .map((node) => [nameOf(node), node]),
  )

/** The directives clients use (`@include`, `@skip` and the document's), with their argument types. */
const requestDirectives = (directives: Map<string, GqlDirectiveDefinition>, reachable: Set<string>): void => {
  for (const name of ["include", "skip"])
    if (!directives.has(name)) for (const item of [name, "Boolean"]) reachable.add(item)
  for (const [name, node] of directives) {
    if (!node.locations.some((location) => REQUEST_LOCATIONS.has(location.value))) continue
    reachable.add(name)
    for (const argument of argumentDefinitionsOf(node)) reachable.add(typeName(argument.type))
  }
}

const reachableTypes = (facts: GraphqlFacts): Set<string> => {
  const schema = schemaOf(facts)
  const directives = directivesOf(facts)
  const reachable = new Set<string>()
  const pending: GqlNode[] = []
  const enter = (node: GqlNode): void => {
    for (const item of subtree(node)) {
      if (!COLLECTED.has(item.kind)) continue
      const name = collectedName(item)
      if (reachable.has(name)) continue
      reachable.add(name)
      if (schema.kind(name) === "Interface") pending.push(...schema.implementations(name))
      else {
        const target = schema.definition(name) ?? directives.get(name)
        if (target !== undefined) pending.push(target)
      }
    }
  }
  const schemaDefinition = facts.nodes("SchemaDefinition").at(-1)
  const roots = schema.rootNames.flatMap((name) => schema.definition(name) ?? [])
  for (const node of [...(schemaDefinition === undefined ? [] : [schemaDefinition]), ...roots]) pending.push(node)
  for (let node = pending.shift(); node !== undefined; node = pending.shift()) enter(node)
  requestDirectives(directives, reachable)
  return reachable
}

const KINDS = [
  "DirectiveDefinition",
  "ObjectTypeDefinition",
  "ObjectTypeExtension",
  "InterfaceTypeDefinition",
  "InterfaceTypeExtension",
  "ScalarTypeDefinition",
  "ScalarTypeExtension",
  "InputObjectTypeDefinition",
  "InputObjectTypeExtension",
  "UnionTypeDefinition",
  "UnionTypeExtension",
  "EnumTypeDefinition",
  "EnumTypeExtension",
]

export const noUnreachableTypes = graphqlRule({
  id: "no-unreachable-types",
  defaults: {},
  read: noOptions,
  check(check) {
    const { facts } = check
    const reachable = reachableTypes(facts)
    for (const node of nodesWhere(facts, isNamed, ...KINDS)) {
      const name = nameOf(node)
      if (reachable.has(name)) continue
      const type = capitalized(lowerWords(node.kind.replace(/(Extension|Definition)$/, "")))
      const message = check.say(
        `${type} \`${name}\` is unreachable.`,
        `${type} ${quote(name)} is not reachable from the root types`,
      )
      check.report(node, nodeRange(node.name), message)
    }
  },
})
