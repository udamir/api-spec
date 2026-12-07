// graphql-eslint's `relay-edge-types` (design chapter 16 §16.6.7, class C): the edge types are the object types the
// `edges` field of a connection type returns (with the extensions' fields, as graphql-eslint reads them from the
// schema); each must have `node` and `cursor` fields, the `Edge` suffix and a `node` implementing `Node`.

import type { GqlType, GqlTypeDefinition, GraphqlFacts } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { nodeRange } from "./locations.ts"
import { nameOf, namedType, typeName } from "./names.ts"
import { interfacesOf, isField } from "./nodes.ts"
import { fieldNamed, isList, objectsMatching } from "./relay.ts"
import { booleanOption, graphqlRule, type GqlCheck } from "./rule.ts"
import { schemaOf } from "./schema.ts"

interface EdgeOptions {
  readonly withEdgeSuffix: boolean
  readonly shouldImplementNode: boolean
  readonly listTypeCanWrapOnlyEdgeType: boolean
}

const ID = "relay-edge-types"

/** The object types connection types return from `edges`. */
const edgeTypes = (facts: GraphqlFacts): Set<string> => {
  const schema = schemaOf(facts)
  const out = new Set<string>()
  for (const node of facts.nodes("ObjectTypeDefinition")) {
    if (!nameOf(node).endsWith("Connection")) continue
    const edges = schema.fields(nameOf(node)).find((field) => field.name.value === "edges")
    const name = typeName(edges?.type)
    if (edges !== undefined && schema.kind(name) === "Object") out.add(name)
  }
  return out
}

const isNamed = (type: GqlType): boolean =>
  type.kind === "NamedType" || (type.kind === "NonNullType" && type.type?.kind === "NamedType")

const NODE_TYPES =
  "return either a Scalar, Enum, Object, Interface, Union, or a non-null wrapper around one of those types."
const CURSOR_TYPES = "return either a String, Scalar, or a non-null wrapper wrapper around one of those types."

const checkNodeField = (check: GqlCheck<EdgeOptions>, node: GqlTypeDefinition): void => {
  const field = fieldNamed(node, "node")
  const type = nameOf(node)
  if (field === undefined) {
    const message = check.say(
      `Edge type must contain a field \`node\` that ${NODE_TYPES}`,
      `Edge type ${quote(type)} has no "node" field`,
    )
    check.report(node, nodeRange(node.name), message)
  } else if (!isNamed(field.type)) {
    const message = check.say(
      `Field \`node\` must ${NODE_TYPES}`,
      `Field "node" of edge type ${quote(type)} returns a list`,
    )
    check.report(field, nodeRange(field.name), message)
  } else if (check.options.shouldImplementNode) {
    const target = schemaOf(check.facts).definition(typeName(field.type))
    if (target?.kind !== "ObjectTypeDefinition") return
    if (interfacesOf(target).some((item) => typeName(item) === "Node")) return
    const message = check.say(
      "Edge type's field `node` must implement `Node` interface.",
      `Field "node" of edge type ${quote(type)} returns a type that does not implement "Node"`,
    )
    check.report(node, nodeRange(node.name), message)
  }
}

const checkCursorField = (check: GqlCheck<EdgeOptions>, node: GqlTypeDefinition): void => {
  const field = fieldNamed(node, "cursor")
  const type = nameOf(node)
  if (field === undefined) {
    const message = check.say(
      `Edge type must contain a field \`cursor\` that ${CURSOR_TYPES}`,
      `Edge type ${quote(type)} has no "cursor" field`,
    )
    check.report(node, nodeRange(node.name), message)
    return
  }
  const name = typeName(field.type)
  if (isNamed(field.type) && (name === "String" || schemaOf(check.facts).kind(name) === "Scalar")) return
  const message = check.say(
    `Field \`cursor\` must ${CURSOR_TYPES}`,
    `Field "cursor" of edge type ${quote(type)} does not return a String or another scalar`,
  )
  check.report(field, nodeRange(field.name), message)
}

const checkConnections = (check: GqlCheck<EdgeOptions>): void => {
  const schema = schemaOf(check.facts)
  for (const node of objectsMatching(check.facts, /Connection$/)) {
    const edges = fieldNamed(node, "edges")
    if (edges === undefined) continue
    const name = namedType(edges.type)
    if (schema.kind(name.value) === "Object") continue
    check.report(
      edges,
      nodeRange(name),
      check.say("Edge type must be an Object type.", `Edge type ${quote(name.value)} is not an object type`),
    )
  }
}

export const relayEdgeTypes = graphqlRule({
  id: ID,
  defaults: { withEdgeSuffix: true, shouldImplementNode: true, listTypeCanWrapOnlyEdgeType: true },
  read: (options): EdgeOptions => ({
    withEdgeSuffix: booleanOption(ID, options, "withEdgeSuffix", true),
    shouldImplementNode: booleanOption(ID, options, "shouldImplementNode", true),
    listTypeCanWrapOnlyEdgeType: booleanOption(ID, options, "listTypeCanWrapOnlyEdgeType", true),
  }),
  check(check) {
    const { facts, options } = check
    const edges = edgeTypes(facts)
    checkConnections(check)
    for (const node of objectsMatching(facts, /^/)) {
      const name = nameOf(node)
      if (!edges.has(name)) continue
      checkNodeField(check, node)
      checkCursorField(check, node)
      if (options.withEdgeSuffix && !name.endsWith("Edge"))
        check.report(
          node,
          nodeRange(node.name),
          check.say('Edge type must have "Edge" suffix.', `Edge type ${quote(name)} has no "Edge" suffix`),
        )
    }
    if (!options.listTypeCanWrapOnlyEdgeType) return
    for (const field of facts.nodes("FieldDefinition").filter(isField))
      if (isList(field.type) && !edges.has(typeName(field.type)))
        check.report(
          field,
          nodeRange(field.type),
          check.say(
            "A list type should only wrap an edge type.",
            `Field ${quote(field.name.value)} returns a list of a type that is not an edge type`,
          ),
        )
  },
})
