// graphql-eslint's Relay rules on connections, `PageInfo` and pagination arguments (design chapter 16 §16.6.7, class
// C): `relay-connection-types`, `relay-page-info` and `relay-arguments`; the referenced types come from the schema view.

import type { GqlField, GqlInputValue, GqlType, GqlTypeDefinition, GraphqlFacts } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { FIRST_CHARACTER, nodeRange } from "./locations.ts"
import { capitalized, displayNodeName, nameOf, namedType } from "./names.ts"
import { argumentDefinitionsOf, fieldsOf, isField, isTypeNode, nodesWhere, outputFieldsOf } from "./nodes.ts"
import { booleanOption, graphqlRule, noOptions, type GqlCheck } from "./rule.ts"
import { schemaOf, type SchemaView } from "./schema.ts"

/** graphql-eslint's `NON_OBJECT_TYPES`. */
export const NON_OBJECT_TYPES = [
  "ScalarTypeDefinition",
  "UnionTypeDefinition",
  "UnionTypeExtension",
  "InputObjectTypeDefinition",
  "InputObjectTypeExtension",
  "EnumTypeDefinition",
  "EnumTypeExtension",
  "InterfaceTypeDefinition",
  "InterfaceTypeExtension",
]

const OBJECTS = ["ObjectTypeDefinition", "ObjectTypeExtension"]

/** Object definitions and extensions whose name a pattern matches. */
export const objectsMatching = (facts: GraphqlFacts, pattern: RegExp): GqlTypeDefinition[] =>
  nodesWhere(facts, isTypeNode, ...OBJECTS).filter((node) => pattern.test(nameOf(node)))

const hasField = (node: GqlTypeDefinition, name: string): boolean =>
  fieldsOf(node).some((field) => field.name.value === name)

export const fieldNamed = (node: GqlTypeDefinition, name: string): GqlField | undefined =>
  outputFieldsOf(node).find((field) => field.name.value === name)

export const isList = (type: GqlType): boolean =>
  type.kind === "ListType" || (type.kind === "NonNullType" && type.type?.kind === "ListType")

const CONNECTION = /Connection$/

const connectionMembers = (check: GqlCheck<undefined>, node: GqlTypeDefinition): void => {
  const say = (vendor: string, native: string, at: GqlField | GqlTypeDefinition, range = nodeRange(node.name)) =>
    check.report(at, range, check.say(vendor, native))
  if (!hasField(node, "edges"))
    say(
      "Connection type must contain a field `edges` that return a list type.",
      `Connection type ${quote(nameOf(node))} has no "edges" field`,
      node,
    )
  if (!hasField(node, "pageInfo"))
    say(
      "Connection type must contain a field `pageInfo` that return a non-null `PageInfo` Object type.",
      `Connection type ${quote(nameOf(node))} has no "pageInfo" field`,
      node,
    )
  const edges = fieldNamed(node, "edges")
  if (edges !== undefined && !isList(edges.type))
    say(
      "`edges` field must return a list type.",
      `Field "edges" of ${quote(nameOf(node))} does not return a list`,
      edges,
      nodeRange(edges.type),
    )
  const pageInfo = fieldNamed(node, "pageInfo")
  if (
    pageInfo !== undefined &&
    !(
      pageInfo.type.kind === "NonNullType" &&
      pageInfo.type.type.kind === "NamedType" &&
      pageInfo.type.type.name.value === "PageInfo"
    )
  )
    say(
      "`pageInfo` field must return a non-null `PageInfo` Object type.",
      `Field "pageInfo" of ${quote(nameOf(node))} does not return a non-null "PageInfo"`,
      pageInfo,
      nodeRange(pageInfo.type),
    )
}

export const relayConnectionTypes = graphqlRule({
  id: "relay-connection-types",
  defaults: {},
  read: noOptions,
  check(check) {
    const { facts } = check
    for (const node of nodesWhere(facts, isTypeNode, ...NON_OBJECT_TYPES))
      if (CONNECTION.test(nameOf(node)))
        check.report(
          node,
          nodeRange(node.name),
          check.say(
            "Connection type must be an Object type.",
            `Connection type ${quote(nameOf(node))} is not an object type`,
          ),
        )
    for (const node of nodesWhere(facts, isTypeNode, ...OBJECTS)) {
      if (CONNECTION.test(nameOf(node))) connectionMembers(check, node)
      else if (hasField(node, "edges") && hasField(node, "pageInfo"))
        check.report(
          node,
          nodeRange(node.name),
          check.say(
            "Connection type must have `Connection` suffix.",
            `${capitalized(displayNodeName(node))} has "edges" and "pageInfo" but no "Connection" suffix`,
          ),
        )
    }
  },
})

/** A string field type: `String` or another scalar, named directly. */
const isStringLike = (schema: SchemaView, type: GqlType): boolean =>
  type.kind === "NamedType" && (type.name.value === "String" || schema.kind(type.name.value) === "Scalar")

interface PageInfoField {
  readonly name: string
  /** A non-null `Boolean` (else a `String` or another scalar). */
  readonly boolean: boolean
}

const pageInfoMessages = (field: GqlField | undefined, { name, boolean }: PageInfoField): [string, string] => {
  const returns = boolean ? "non-null Boolean" : "either String or Scalar, which can be null if there are no results"
  if (field === undefined)
    return [
      `\`PageInfo\` must contain a field \`${name}\`, that return ${returns}.`,
      `"PageInfo" has no ${quote(name)} field`,
    ]
  const native = boolean ? "a non-null Boolean" : "a String or another scalar"
  return [`Field \`${name}\` must return ${returns}.`, `Field ${quote(name)} of "PageInfo" does not return ${native}`]
}

const isAllowed = (schema: SchemaView, type: GqlType, boolean: boolean): boolean =>
  boolean
    ? type.kind === "NonNullType" && type.type.kind === "NamedType" && type.type.name.value === "Boolean"
    : isStringLike(schema, type)

const pageInfoField = (check: GqlCheck<undefined>, node: GqlTypeDefinition, spec: PageInfoField): void => {
  const field = fieldNamed(node, spec.name)
  if (field !== undefined && isAllowed(schemaOf(check.facts), field.type, spec.boolean)) return
  const [vendor, native] = pageInfoMessages(field, spec)
  check.report(field ?? node, nodeRange(field?.name ?? node.name), check.say(vendor, native))
}

const PAGE_INFO_FIELDS: readonly PageInfoField[] = [
  { name: "hasPreviousPage", boolean: true },
  { name: "hasNextPage", boolean: true },
  { name: "startCursor", boolean: false },
  { name: "endCursor", boolean: false },
]

export const relayPageInfo = graphqlRule({
  id: "relay-page-info",
  defaults: {},
  read: noOptions,
  check(check) {
    const { facts } = check
    if (schemaOf(facts).kind("PageInfo") === undefined)
      check.report(
        facts.document,
        FIRST_CHARACTER,
        check.say("The server must provide a `PageInfo` object.", 'The schema has no "PageInfo" type'),
      )
    for (const node of nodesWhere(facts, isTypeNode, ...NON_OBJECT_TYPES))
      if (nameOf(node) === "PageInfo")
        check.report(
          node,
          nodeRange(node.name),
          check.say("`PageInfo` must be an Object type.", '"PageInfo" is not an object type'),
        )
    for (const node of nodesWhere(facts, isTypeNode, "ObjectTypeDefinition")) {
      if (nameOf(node) !== "PageInfo") continue
      for (const spec of PAGE_INFO_FIELDS) pageInfoField(check, node, spec)
    }
  },
})

// ---------------------------------------------------------------------------------------------------------------
// relay-arguments
// ---------------------------------------------------------------------------------------------------------------

const argumentProblem = (schema: SchemaView, argument: GqlInputValue | undefined, typeName: string): boolean => {
  if (argument === undefined) return true
  const type = argument.type.kind === "NonNullType" ? argument.type.type : argument.type
  if (type.kind !== "NamedType") return true
  const name = type.name.value
  return !(name === typeName || (typeName === "String" && schema.kind(name) === "Scalar"))
}

interface ArgumentSpec {
  readonly name: string
  readonly typeName: string
}

/** The pagination arguments to check: forward and backward, each when `includeBoth` or when one of its pair is given. */
const PAGES: readonly (readonly [readonly string[], readonly ArgumentSpec[]])[] = [
  [
    ["first", "after"],
    [
      { name: "first", typeName: "Int" },
      { name: "after", typeName: "String" },
    ],
  ],
  [
    ["last", "before"],
    [
      { name: "last", typeName: "Int" },
      { name: "before", typeName: "String" },
    ],
  ],
]

const argumentMessages = (
  field: GqlField,
  argument: GqlInputValue | undefined,
  spec: ArgumentSpec,
): [string, string] => {
  const { name, typeName } = spec
  const returns = typeName === "String" ? "String or Scalar" : typeName
  const nativeType = typeName === "String" ? "String or another scalar" : typeName
  const fieldName = field.name.value
  return argument === undefined
    ? [
        `Field \`${fieldName}\` must contain an argument \`${name}\`, that return ${returns}.`,
        `Field ${quote(fieldName)} has no ${quote(name)} argument of type ${nativeType}`,
      ]
    : [
        `Argument \`${name}\` must return ${returns}.`,
        `Argument ${quote(name)} of ${quote(fieldName)} is not of type ${nativeType}`,
      ]
}

const checkArgument = (
  check: GqlCheck<boolean>,
  field: GqlField,
  args: Map<string, GqlInputValue>,
  spec: ArgumentSpec,
): void => {
  const argument = args.get(spec.name)
  if (!argumentProblem(schemaOf(check.facts), argument, spec.typeName)) return
  const [vendor, native] = argumentMessages(field, argument, spec)
  check.report(argument ?? field, nodeRange((argument ?? field).name), check.say(vendor, native))
}

const MISSING_PAGINATION =
  "A field that returns a Connection type must include forward pagination arguments (`first` and `after`), backward pagination arguments (`last` and `before`), or both."

const checkPagination = (check: GqlCheck<boolean>, field: GqlField): void => {
  const args = new Map(argumentDefinitionsOf(field).map((argument) => [argument.name.value, argument]))
  const forward = args.has("first") && args.has("after")
  const backward = args.has("last") && args.has("before")
  if (!forward && !backward) {
    const native = `Field ${quote(field.name.value)} returns a connection without "first" and "after" or "last" and "before" arguments`
    check.report(field, nodeRange(field.name), check.say(MISSING_PAGINATION, native))
    return
  }
  for (const [names, specs] of PAGES)
    if (check.options || names.some((name) => args.has(name)))
      for (const spec of specs) checkArgument(check, field, args, spec)
}

export const relayArguments = graphqlRule({
  id: "relay-arguments",
  defaults: { includeBoth: true },
  read: (options) => booleanOption("relay-arguments", options, "includeBoth", true),
  check(check) {
    for (const field of check.facts.nodes("FieldDefinition").filter(isField))
      if (CONNECTION.test(namedType(field.type).value)) checkPagination(check, field)
  },
})
