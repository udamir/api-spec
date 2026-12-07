// graphql-eslint's rules on the members of types (design chapter 16 §16.6.7, class L): `no-typename-prefix`,
// `unique-enum-value-names`, `require-nullable-fields-with-oneof`, `require-type-pattern-with-oneof` and
// `strict-id-in-types`, each over the definitions and extensions graphql-eslint visits.

import type { GqlField, GqlTypeDefinition } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { nodeRange } from "./locations.ts"
import { capitalized, displayNodeName, englishJoin, getNodeName, nameOf } from "./names.ts"
import { fieldsOf, isDirective, isTypeNode, nodesWhere, outputFieldsOf, parentOf, valuesOf } from "./nodes.ts"
import { graphqlRule, noOptions, objectOption, stringsOption, type GqlCheck } from "./rule.ts"
import { schemaOf } from "./schema.ts"

export const noTypenamePrefix = graphqlRule({
  id: "no-typename-prefix",
  defaults: {},
  read: noOptions,
  check(check) {
    const { facts } = check
    const types = nodesWhere(
      facts,
      isTypeNode,
      "ObjectTypeDefinition",
      "ObjectTypeExtension",
      "InterfaceTypeDefinition",
      "InterfaceTypeExtension",
    )
    for (const node of types) {
      const typeName = nameOf(node)
      for (const field of fieldsOf(node)) {
        const fieldName = field.name.value
        if (!fieldName.toLowerCase().startsWith(typeName.toLowerCase())) continue
        const message = check.say(
          `Field "${fieldName}" starts with the name of the parent type "${typeName}"`,
          `Field ${quote(fieldName)} starts with the name of its type ${quote(typeName)}`,
        )
        check.report(field, nodeRange(field.name), message)
      }
    }
  },
})

export const uniqueEnumValueNames = graphqlRule({
  id: "unique-enum-value-names",
  defaults: {},
  read: noOptions,
  check(check) {
    const { facts } = check
    for (const node of nodesWhere(facts, isTypeNode, "EnumTypeDefinition", "EnumTypeExtension")) {
      const values = valuesOf(node)
      values.forEach((value, index) => {
        const lower = value.name.value.toLowerCase()
        if (values.findIndex((item) => item.name.value.toLowerCase() === lower) === index) return
        const message = check.say(
          `Unexpected case-insensitive enum values duplicates for ${getNodeName(facts, value)}`,
          `Enum value ${quote(value.name.value)} of ${displayNodeName(node)} duplicates another value ignoring case`,
        )
        check.report(value, nodeRange(value.name), message)
      })
    }
  },
})

/** The `@oneOf` usages with the definition they are written on. */
const oneOfUsages = (check: GqlCheck<unknown>, kinds: readonly string[]): GqlTypeDefinition[] =>
  check.facts
    .nodes("Directive")
    .filter(isDirective)
    .flatMap((directive) => {
      if (directive.name.value !== "oneOf") return []
      const parent = parentOf(check.facts, directive)
      return isTypeNode(parent) && kinds.includes(parent.kind) ? [parent] : []
    })

export const requireNullableFieldsWithOneof = graphqlRule({
  id: "require-nullable-fields-with-oneof",
  defaults: {},
  read: noOptions,
  check(check) {
    for (const parent of oneOfUsages(check, ["ObjectTypeDefinition", "InputObjectTypeDefinition"]))
      for (const field of fieldsOf(parent)) {
        if (field.type.kind !== "NonNullType") continue
        const message = check.say(
          `${getNodeName(check.facts, field)} must be nullable when "@oneOf" is in use`,
          `${capitalized(displayNodeName(field))} of ${displayNodeName(parent)} is non-null, but "@oneOf" needs nullable fields`,
        )
        check.report(field, nodeRange(field.name), message)
      }
  },
})

export const requireTypePatternWithOneof = graphqlRule({
  id: "require-type-pattern-with-oneof",
  defaults: {},
  read: noOptions,
  check(check) {
    for (const parent of oneOfUsages(check, ["ObjectTypeDefinition"]))
      for (const fieldName of ["error", "ok"]) {
        if (fieldsOf(parent).some((field) => field.name.value === fieldName)) continue
        const message = check.say(
          `${displayNodeName(parent)} is defined as output with "@oneOf" and must be defined with "${fieldName}" field`,
          `${capitalized(displayNodeName(parent))} uses "@oneOf" and has no ${quote(fieldName)} field`,
        )
        check.report(parent, nodeRange(parent.name), message)
      }
  },
})

interface StrictIdOptions {
  readonly names: readonly string[]
  readonly types: readonly string[]
  readonly exceptTypes: readonly string[]
  readonly exceptSuffixes: readonly string[]
}

const STRICT_ID = "strict-id-in-types"

const readStrictId = (options: Readonly<Record<string, unknown>>): StrictIdOptions => {
  const exceptions = objectOption(STRICT_ID, options, "exceptions") ?? {}
  return {
    names: stringsOption(STRICT_ID, options, "acceptedIdNames") ?? ["id"],
    types: stringsOption(STRICT_ID, options, "acceptedIdTypes") ?? ["ID"],
    exceptTypes: stringsOption(STRICT_ID, exceptions, "types") ?? [],
    exceptSuffixes: stringsOption(STRICT_ID, exceptions, "suffixes") ?? [],
  }
}

const isValidId = (field: GqlField, options: StrictIdOptions): boolean => {
  const inner = field.type.kind === "NonNullType" ? field.type.type : undefined
  return (
    options.names.includes(field.name.value) && inner?.kind === "NamedType" && options.types.includes(inner.name.value)
  )
}

export const strictIdInTypes = graphqlRule({
  id: STRICT_ID,
  defaults: { acceptedIdNames: ["id"], acceptedIdTypes: ["ID"], exceptions: {} },
  read: readStrictId,
  check(check) {
    const { options } = check
    const roots = schemaOf(check.facts).rootNames
    for (const node of nodesWhere(check.facts, isTypeNode, "ObjectTypeDefinition")) {
      const name = nameOf(node)
      if (roots.includes(name) || options.exceptTypes.includes(name)) continue
      if (options.exceptSuffixes.some((suffix) => name.endsWith(suffix))) continue
      const ids = outputFieldsOf(node).filter((field) => isValidId(field, options))
      if (node.fields !== undefined && ids.length === 1) continue
      const names = englishJoin(options.names)
      const types = englishJoin(options.types)
      const message = check.say(
        `${displayNodeName(node)} must have exactly one non-nullable unique identifier.\nAccepted name${options.names.length > 1 ? "s" : ""}: ${names}.\nAccepted type${options.types.length > 1 ? "s" : ""}: ${types}.`,
        `${capitalized(displayNodeName(node))} has ${String(ids.length)} non-null identifier fields instead of one (names: ${names}; types: ${types})`,
      )
      check.report(node, nodeRange(node.name), message)
    }
  },
})
