// graphql-eslint's rules on the root types (design chapter 16 §16.6.7, classes L and C): `input-name`, `no-root-type`,
// `no-scalar-result-type-on-mutation`, `require-field-of-type-query-in-mutation-result` and
// `require-nullable-result-in-root`. The context rules read the referenced type from the schema view.

import type { GqlNode, GqlTypeDefinition, GraphqlFacts } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { nodeRange } from "./locations.ts"
import { capitalized, displayNodeName, getNodeName, nameOf, namedType, typeName } from "./names.ts"
import { fieldsOf, isField, isInputValue, isTypeNode, nodesWhere, outputFieldsOf, parentOf } from "./nodes.ts"
import { booleanOption, graphqlRule, invalidOption, noOptions, stringsOption } from "./rule.ts"
import { schemaOf } from "./schema.ts"

const OBJECTS = ["ObjectTypeDefinition", "ObjectTypeExtension"]

/** The object definitions and extensions of one type name. */
const objectsNamed = (facts: GraphqlFacts, name: string | undefined): GqlTypeDefinition[] =>
  name === undefined ? [] : nodesWhere(facts, isTypeNode, ...OBJECTS).filter((node) => nameOf(node) === name)

interface InputNameOptions {
  readonly checkInputType: boolean
  readonly caseSensitiveInputType: boolean
  readonly checkQueries: boolean
  readonly checkMutations: boolean
}

const INPUT_NAME = "input-name"

const checked = (options: InputNameOptions, parent: GqlNode | undefined): boolean =>
  parent !== undefined &&
  OBJECTS.includes(parent.kind) &&
  ((options.checkMutations && nameOf(parent) === "Mutation") || (options.checkQueries && nameOf(parent) === "Query"))

/** The arguments of fields of the types `input-name` checks, with their field and type. */
const checkedArguments = (facts: GraphqlFacts, options: InputNameOptions) =>
  facts
    .nodes("InputValueDefinition")
    .filter(isInputValue)
    .flatMap((argument) => {
      const field = parentOf(facts, argument)
      if (!isField(field)) return []
      const parent = parentOf(facts, field)
      return checked(options, parent) ? [{ argument, field, parent: nameOf(parent) }] : []
    })

export const inputName = graphqlRule({
  id: INPUT_NAME,
  defaults: { checkInputType: false, caseSensitiveInputType: true, checkQueries: false, checkMutations: true },
  read: (options): InputNameOptions => ({
    checkInputType: booleanOption(INPUT_NAME, options, "checkInputType", false),
    caseSensitiveInputType: booleanOption(INPUT_NAME, options, "caseSensitiveInputType", true),
    checkQueries: booleanOption(INPUT_NAME, options, "checkQueries", false),
    checkMutations: booleanOption(INPUT_NAME, options, "checkMutations", true),
  }),
  check(check) {
    const { options } = check
    for (const { argument, field, parent } of checkedArguments(check.facts, options)) {
      const name = argument.name.value
      if (name !== "input") {
        const message = check.say(
          `Input "${name}" should be named "input" for "${parent}.${field.name.value}"`,
          `Argument ${quote(name)} of ${quote(`${parent}.${field.name.value}`)} is not named "input"`,
        )
        check.report(argument, nodeRange(argument.name), message)
      }
      const type = namedType(argument.type)
      if (!options.checkInputType) continue
      const expected = `${field.name.value}Input`
      const differs =
        (options.caseSensitiveInputType && type.value !== expected) ||
        type.value.toLowerCase() !== expected.toLowerCase()
      if (!differs) continue
      const message = check.say(
        `Input type \`${type.value}\` name should be \`${expected}\`.`,
        `Input type ${quote(type.value)} is not named ${quote(expected)}`,
      )
      check.report(argument, nodeRange(type), message)
    }
  },
})

const NO_ROOT = "no-root-type"

export const noRootType = graphqlRule({
  id: NO_ROOT,
  defaults: { disallow: ["mutation", "subscription"] },
  read: (options) => {
    const disallow = stringsOption(NO_ROOT, options, "disallow") ?? ["mutation", "subscription"]
    for (const item of disallow)
      if (item !== "mutation" && item !== "subscription")
        throw invalidOption(NO_ROOT, `"disallow" must hold "mutation" or "subscription"`)
    return disallow
  },
  check(check) {
    const { roots } = check.facts
    const names = [
      check.options.includes("mutation") ? roots.mutation : undefined,
      check.options.includes("subscription") ? roots.subscription : undefined,
    ]
    for (const node of names.flatMap((name) => objectsNamed(check.facts, name))) {
      const name = nameOf(node)
      const message = check.say(`Root type \`${name}\` is forbidden.`, `Root type ${quote(name)} is not allowed`)
      check.report(node, nodeRange(node.name), message)
    }
  },
})

/** Each field of the mutation type's definitions and extensions with the name of its result type. */
const mutationResults = (facts: GraphqlFacts) =>
  objectsNamed(facts, facts.roots.mutation).flatMap((node) =>
    outputFieldsOf(node).map((field) => ({ field, name: namedType(field.type) })),
  )

export const noScalarResultTypeOnMutation = graphqlRule({
  id: "no-scalar-result-type-on-mutation",
  defaults: {},
  read: noOptions,
  check(check) {
    const schema = schemaOf(check.facts)
    for (const { field, name } of mutationResults(check.facts)) {
      if (schema.kind(name.value) !== "Scalar") continue
      const message = check.say(
        `Unexpected scalar result type \`${name.value}\` for ${getNodeName(check.facts, field)}`,
        `Mutation ${quote(field.name.value)} returns the scalar ${quote(name.value)}`,
      )
      check.report(field, nodeRange(name), message)
    }
  },
})

export const requireFieldOfTypeQueryInMutationResult = graphqlRule({
  id: "require-field-of-type-query-in-mutation-result",
  defaults: {},
  read: noOptions,
  check(check) {
    const query = check.facts.roots.query
    if (query === undefined) return
    const schema = schemaOf(check.facts)
    for (const { field, name } of mutationResults(check.facts)) {
      const definition = schema.definition(name.value)
      if (definition?.kind !== "ObjectTypeDefinition") continue
      if (fieldsOf(definition).some((item) => typeName(item.type) === query)) continue
      const message = check.say(
        `Mutation result type "${name.value}" must contain field of type "${query}"`,
        `Mutation result type ${quote(name.value)} has no field of type ${quote(query)}`,
      )
      check.report(field, nodeRange(name), message)
    }
  },
})

export const requireNullableResultInRoot = graphqlRule({
  id: "require-nullable-result-in-root",
  defaults: {},
  read: noOptions,
  check(check) {
    const { facts } = check
    const schema = schemaOf(facts)
    const roots = new Set([facts.roots.query, facts.roots.mutation])
    for (const node of [...roots].flatMap((name) => objectsNamed(facts, name)))
      for (const field of outputFieldsOf(node)) {
        const inner = field.type.kind === "NonNullType" ? field.type.type : undefined
        if (inner?.kind !== "NamedType") continue
        const name = inner.name.value
        const definition = schema.definition(name)
        const result =
          definition === undefined ? (schema.kind(name) === undefined ? "" : name) : getNodeName(facts, definition)
        const message = check.say(
          `Unexpected non-null result ${result} in ${getNodeName(facts, node)}`,
          `${capitalized(displayNodeName(field))} of root ${displayNodeName(node)} has a non-null result`,
        )
        check.report(field, nodeRange(field.type), message)
      }
  },
})
