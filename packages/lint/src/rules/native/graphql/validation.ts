// The 11 graphql-js type-system validations graphql-eslint wraps (design chapter 16 §16.6.7, classes X and S; the
// spec-level GraphQL rules of `aspec:recommended`, TR-43): graphql-js's own SDL validation rules run on the document by
// the adapter (`GraphqlFacts.validate`, once per rule and document), so the messages and "Did you mean" lists are
// graphql-js's. Each problem is located as graphql-eslint locates it: the token at graphql-js's position, or for a
// directive's `@` the node one character into its name. Native messages restate graphql-js's in aspec lint's wording.

import type { GqlNode, GqlToken, GqlValidationError, GraphqlFacts, Range } from "../../../core/index.ts"
import { nodeRange, pointRange, tokenRange } from "./locations.ts"
import { graphqlRule, stringsOption, type GraphqlRuleSpec } from "./rule.ts"

/** The tokens of a document by `line:column` (graphql-js's 1-based positions), built once per document. */
const tokenIndexes = new WeakMap<GraphqlFacts, Map<string, GqlToken>>()

const tokensOf = (facts: GraphqlFacts): Map<string, GqlToken> => {
  let tokens = tokenIndexes.get(facts)
  if (tokens === undefined) {
    tokens = new Map(facts.tokens().map((token) => [`${String(token.line)}:${String(token.column)}`, token]))
    tokenIndexes.set(facts, tokens)
  }
  return tokens
}

/** Where graphql-eslint reports a graphql-js error, and the node whose GraphAPI path the result takes. */
const placeOf = (facts: GraphqlFacts, error: GqlValidationError): { node: GqlNode; range: Range } => {
  const token = tokensOf(facts).get(`${String(error.line)}:${String(error.column)}`)
  // graphql-js locates its errors at nodes, so at the first token of one, inside the document
  /* v8 ignore start */
  if (token === undefined) return { node: facts.document, range: pointRange(error.line, error.column - 1) }
  const at = (offset: number): GqlNode => facts.nodeAt(offset) ?? facts.document
  /* v8 ignore stop */
  if (token.kind === "@") {
    const node = at(token.end + 1)
    return { node, range: nodeRange(node) }
  }
  return { node: at(token.start), range: tokenRange(token) }
}

/** graphql-js's message in aspec lint's wording (a trailing "Did you mean" list kept as a clause). */
const NATIVE: readonly (readonly [RegExp, (...groups: string[]) => string])[] = [
  [/^Unknown type "(.*)"\.$/, (name) => `Type "${name}" is not defined`],
  [/^Unknown directive "@(.*)"\.$/, (name) => `Directive "@${name}" is not defined`],
  [/^Directive "@(.*)" may not be used on (.*)\.$/, (name, where) => `Directive "@${name}" is not allowed on ${where}`],
  [
    /^Unknown argument "(.*)" on directive "@(.*)"\.$/,
    (arg, name) => `Argument "${arg}" is not defined on directive "@${name}"`,
  ],
  [
    /^Directive "@(.*)" argument "(.*)" of type "(.*)" is required, but it was not provided\.$/,
    (name, arg, type) => `Directive "@${name}" has no argument "${arg}", which is required (type "${type}")`,
  ],
  [/^Must provide only one schema definition\.$/, () => "Schema is defined more than once"],
  [
    /^There can be only one (.*) type in schema\.$/,
    (operation) => `Schema defines the ${operation} type more than once`,
  ],
  [/^There can be only one type named "(.*)"\.$/, (name) => `Type "${name}" is defined more than once`],
  [
    /^Field "([^."]*)\.(.*)" can only be defined once\.$/,
    (type, field) => `Field "${field}" of type "${type}" is defined more than once`,
  ],
  [/^There can be only one directive named "@(.*)"\.$/, (name) => `Directive "@${name}" is defined more than once`],
  [
    /^The directive "@(.*)" can only be used once at this location\.$/,
    (name) => `Directive "@${name}" is used more than once here`,
  ],
  [/^Cannot extend type "(.*)" because it is not defined\.$/, (name) => `Extended type "${name}" is not defined`],
  [
    /^Cannot extend non-(.*) type "(.*)"\.$/,
    (kind, name) => `Type "${name}" is not a ${kind} type and cannot be extended as one`,
  ],
]

/** The native wording of a graphql-js message. */
export const nativeMessage = (message: string): string => {
  const at = message.indexOf(" Did you mean ")
  const main = at < 0 ? message : message.slice(0, at)
  const suggestions = at < 0 ? undefined : message.slice(at + " Did you mean ".length, -1)
  for (const [pattern, write] of NATIVE) {
    const match = pattern.exec(main)
    if (match !== null)
      return `${write(...match.slice(1))}${suggestions === undefined ? "" : `; did you mean ${suggestions}`}`
  }
  // the table covers every message the SDL rules give
  /* v8 ignore next */
  return message.replace(/\.$/, "")
}

const validation = (id: string, rule: string, extra: Partial<GraphqlRuleSpec<undefined>> = {}) =>
  graphqlRule<undefined>({
    id,
    defaults: {},
    read: () => undefined,
    ...extra,
    check(check) {
      const { facts } = check
      // graphql-js parses no document without definitions, so the document always has some (graphql-eslint skips an
      // empty one)
      for (const error of facts.validate(rule)) {
        const { node, range } = placeOf(facts, error)
        check.report(node, range, check.say(error.message, nativeMessage(error.message)))
      }
    },
  })

export const knownTypeNames = validation("known-type-names", "KnownTypeNamesRule")
// `ignoreClientDirectives` names directives of operations, which a schema has none of
export const knownDirectives = validation("known-directives", "KnownDirectivesRule", {
  defaults: { ignoreClientDirectives: [] },
  read: (options) => {
    stringsOption("known-directives", options, "ignoreClientDirectives")
    return undefined
  },
})
export const knownArgumentNames = validation("known-argument-names", "KnownArgumentNamesOnDirectivesRule")
export const providedRequiredArguments = validation(
  "provided-required-arguments",
  "ProvidedRequiredArgumentsOnDirectivesRule",
)
export const loneSchemaDefinition = validation("lone-schema-definition", "LoneSchemaDefinitionRule")
export const possibleTypeExtension = validation("possible-type-extension", "PossibleTypeExtensionsRule")
export const uniqueTypeNames = validation("unique-type-names", "UniqueTypeNamesRule")
export const uniqueFieldDefinitionNames = validation("unique-field-definition-names", "UniqueFieldDefinitionNamesRule")
export const uniqueOperationTypes = validation("unique-operation-types", "UniqueOperationTypesRule")
export const uniqueDirectiveNames = validation("unique-directive-names", "UniqueDirectiveNamesRule")
export const uniqueDirectiveNamesPerLocation = validation(
  "unique-directive-names-per-location",
  "UniqueDirectivesPerLocationRule",
)
