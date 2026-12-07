// graphql-eslint's description rules (design chapter 16 §16.6.7): `description-style` (the description style, a
// source fact), `no-hashtag-description` (`#` comments before definitions and members, from the token stream) and
// `require-description` (class L, with `rootField` and the certified subset of `ignoredSelectors`).

import type { GqlNode, GqlToken, GraphqlFacts } from "../../../core/index.ts"
import { nodeRange, pointRange } from "./locations.ts"
import { capitalized, getNodeName } from "./names.ts"
import { fieldsOf, isNamed, isStringValue, member, nodesWhere, parentOf } from "./nodes.ts"
import { defaultsOf, enumOption, graphqlRule, noOptions, stringsOption } from "./rule.ts"
import { nodesOf, schemaOf, TYPE_DEFINITIONS } from "./schema.ts"
import { compileSelector, type Selector } from "./selectors.ts"

export const descriptionStyle = graphqlRule({
  id: "description-style",
  defaults: { style: "block" },
  read: (options) => enumOption("description-style", options, "style", ["block", "inline"]) ?? "block",
  check(check) {
    const { facts } = check
    const block = check.options === "block"
    for (const node of facts.nodes("StringValue").filter(isStringValue)) {
      const parent = parentOf(facts, node)
      if (member(parent, "description") !== node || node.block === block) continue
      const subject = getNodeName(facts, parent)
      const message = check.say(
        `Unexpected ${block ? "inline" : "block"} description for ${subject}`,
        `Description of ${subject || "the schema"} is not a ${block ? "block" : "single-line"} string`,
      )
      const range = nodeRange(node)
      check.report(parent, block ? range : { start: range.start, end: range.start }, message)
    }
  },
})

/** The node a comment documents: graphql-eslint's `getNodeByRangeIndex` one character past the next name's end. */
const documented = (facts: GraphqlFacts, next: GqlToken): GqlNode | undefined => {
  const node = facts.nodeAt(next.end + 1)
  return node === undefined || "name" in node ? node : parentOf(facts, node)
}

const isDescriptionComment = (token: GqlToken): token is GqlToken & { prev: GqlToken; next: GqlToken } => {
  const { prev, next } = token
  return (
    token.kind === "Comment" &&
    prev !== null &&
    next !== null &&
    !token.value.trimStart().startsWith("eslint") &&
    token.line !== prev.line &&
    next.kind === "Name" &&
    next.line - token.line < 2
  )
}

export const noHashtagDescription = graphqlRule({
  id: "no-hashtag-description",
  defaults: {},
  read: noOptions,
  check(check) {
    const { facts } = check
    const first = facts.document.definitions[0]?.kind
    if (first === "OperationDefinition" || first === "FragmentDefinition") return
    for (const token of facts.tokens()) {
      if (!isDescriptionComment(token)) continue
      const node = documented(facts, token.next)
      const subject = getNodeName(facts, node)
      const message = check.say(
        `Unexpected GraphQL descriptions as hashtag \`#\` for ${subject}.\nPrefer using \`"""\` for multiline, or \`"\` for a single line description.`,
        `Comment before ${subject || "a definition"} is a "#" comment, not a description`,
      )
      check.report(node ?? facts.document, pointRange(token.line, token.column - 1), message)
    }
  },
})

// ---------------------------------------------------------------------------------------------------------------
// require-description
// ---------------------------------------------------------------------------------------------------------------

const DESCRIBED_KINDS = [
  ...TYPE_DEFINITIONS,
  "DirectiveDefinition",
  "FieldDefinition",
  "InputValueDefinition",
  "EnumValueDefinition",
  "OperationDefinition",
]

interface RequireDescription {
  readonly kinds: ReadonlySet<string>
  readonly rootField: boolean
  readonly ignored: readonly Selector[]
}

const REQUIRE_DESCRIPTION = "require-description"

const readRequireDescription = (options: Readonly<Record<string, unknown>>): RequireDescription => {
  const { types, rootField, ignoredSelectors, ...rest } = options
  const kinds = new Set(types === true ? TYPE_DEFINITIONS : [])
  for (const [kind, enabled] of Object.entries(rest)) {
    if (enabled === true) kinds.add(kind)
    else kinds.delete(kind)
  }
  const ignored = stringsOption(REQUIRE_DESCRIPTION, { ignoredSelectors }, "ignoredSelectors") ?? []
  return {
    kinds,
    rootField: rootField === true,
    ignored: ignored.map((selector) => compileSelector(REQUIRE_DESCRIPTION, selector)),
  }
}

/**
 * The fields of the root type when the schema has exactly one: graphql-eslint joins the root type names with "," in a
 * regular expression group, which matches a type name only when there is one root type.
 */
const rootFields = (facts: GraphqlFacts): GqlNode[] => {
  const roots = schemaOf(facts).rootNames
  if (roots.length !== 1) return []
  const [root] = roots
  return nodesWhere(facts, isNamed, "ObjectTypeDefinition", "ObjectTypeExtension")
    .filter((node) => node.name.value === root)
    .flatMap((node) => fieldsOf(node))
}

export const requireDescription = graphqlRule({
  id: REQUIRE_DESCRIPTION,
  defaults: defaultsOf({ types: undefined, rootField: undefined, ignoredSelectors: [] }, DESCRIBED_KINDS),
  read: readRequireDescription,
  check(check) {
    const { facts, options } = check
    const nodes = new Set([...nodesOf(facts, ...options.kinds), ...(options.rootField ? rootFields(facts) : [])])
    for (const node of [...nodes].filter(isNamed)) {
      if (options.ignored.some((selector) => selector.matches(node, facts))) continue
      if ((node.description?.value.trim() ?? "") !== "") continue
      const subject = getNodeName(facts, node)
      const message = check.say(`Description is required for ${subject}`, `${capitalized(subject)} has no description`)
      check.report(node, nodeRange(node.name), message)
    }
  },
})
