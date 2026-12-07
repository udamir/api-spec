// graphql-eslint's `alphabetize` on a schema (design chapter 16 §16.6.7, class L): the members of each definition and
// extension in the order they are written (fields, enum values, arguments of fields, directive definitions and
// directive usages) and the document's definitions (source facts), compared with `localeCompare` as graphql-eslint
// does, with its `groups`. Operation options (`selections`, `variables`, the `Field` arguments) have nothing to check
// in a schema.

import type { GqlNode } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { nodeRange } from "./locations.ts"
import { displayNodeName, lowerWords, nameOf } from "./names.ts"
import { argumentsOf, fieldsOf, isNamed, valuesOf } from "./nodes.ts"
import { booleanOption, graphqlRule, invalidOption, stringsOption, type GqlCheck } from "./rule.ts"
import { nodesOf } from "./schema.ts"

interface AlphabetizeOptions {
  readonly fields: readonly string[]
  readonly values: boolean
  readonly arguments: readonly string[]
  readonly definitions: boolean
  readonly groups: readonly string[] | undefined
}

const ID = "alphabetize"

const FIELDS = ["ObjectTypeDefinition", "InterfaceTypeDefinition", "InputObjectTypeDefinition"]
const ARGUMENTS = ["FieldDefinition", "Field", "DirectiveDefinition", "Directive"]

const within = (name: string, values: readonly string[] | undefined, allowed: readonly string[]): readonly string[] => {
  for (const value of values ?? [])
    if (!allowed.includes(value)) throw invalidOption(ID, `"${name}" must hold ${allowed.join(", ")}`)
  return values ?? []
}

const read = (options: Readonly<Record<string, unknown>>): AlphabetizeOptions => {
  stringsOption(ID, options, "selections")
  booleanOption(ID, options, "variables", false)
  const groups = stringsOption(ID, options, "groups")
  if (groups !== undefined && !groups.includes("*")) throw invalidOption(ID, '"groups" must contain "*"')
  return {
    fields: within("fields", stringsOption(ID, options, "fields"), FIELDS),
    values: booleanOption(ID, options, "values", false),
    arguments: within("arguments", stringsOption(ID, options, "arguments"), ARGUMENTS),
    definitions: booleanOption(ID, options, "definitions", false),
    groups,
  }
}

const groupIndex = (node: GqlNode, groups: readonly string[]): number => {
  const index = groups.indexOf(nameOf(node))
  return index === -1 ? groups.indexOf("*") : index
}

/** Whether `current` is out of order after `previous` (graphql-eslint's `checkNodes` step). */
const outOfOrder = (previous: GqlNode, current: GqlNode, groups: readonly string[] | undefined): boolean => {
  const previousName = nameOf(previous)
  if (previousName === "") return true
  const compared = previousName.localeCompare(nameOf(current))
  let byGroup = false
  if (groups !== undefined && groups.length > 0) {
    const before = groupIndex(previous, groups)
    const after = groupIndex(current, groups)
    byGroup = before - after > 0
    if (before < after) return false
  }
  if (byGroup || compared === 1) return true
  return compared === 0 && previous.kind.endsWith("Extension") && !current.kind.endsWith("Extension")
}

const checkNodes = (check: GqlCheck<AlphabetizeOptions>, list: readonly GqlNode[]): void => {
  list.forEach((current, i) => {
    const previous = list[i - 1]
    if (previous === undefined || !isNamed(current) || !outOfOrder(previous, current, check.options.groups)) return
    const before = nameOf(previous) === "" ? lowerWords(previous.kind) : displayNodeName(previous)
    const message = check.say(
      `${displayNodeName(current)} should be before ${before}`,
      `${displayNodeName(current).replace(/^./, (c) => c.toUpperCase())} is not in alphabetical order: it comes before ${nameOf(previous) === "" ? `the ${before}` : quote(nameOf(previous))}`,
    )
    check.report(current, nodeRange(current.name), message)
  })
}

export const alphabetize = graphqlRule({
  id: ID,
  defaults: {
    fields: undefined,
    values: undefined,
    selections: undefined,
    variables: undefined,
    arguments: undefined,
    definitions: undefined,
    groups: undefined,
  },
  read,
  check(check) {
    const { facts, options } = check
    const fieldKinds = options.fields.flatMap((kind) => [kind, kind.replace(/Definition$/, "Extension")])
    for (const node of nodesOf(facts, ...fieldKinds)) checkNodes(check, fieldsOf(node))
    if (options.values)
      for (const node of nodesOf(facts, "EnumTypeDefinition", "EnumTypeExtension")) checkNodes(check, valuesOf(node))
    for (const node of nodesOf(facts, ...options.arguments.filter((kind) => kind !== "Field")))
      checkNodes(check, argumentsOf(node))
    if (options.definitions) checkNodes(check, facts.document.definitions)
  },
})
