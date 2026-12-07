// The shell of a GraphQL rule (design chapter 16 §16.6.7, stage TG): a catalog implementation whose IR rule carries a
// tree rule on the GraphAPI kind tree's root (`gql:Document`, one visit per document). The rule reads the adapter's
// source facts (`ctx.adapterFacts("graphapi")`: the SDL's syntax tree indexed once per document and shared by every
// rule) and reports at the GraphAPI path of the node it names, located at graphql-eslint's ESLint range. Under the
// `graphql-eslint` profile its messages are graphql-eslint's, under the native profile aspec lint's own wording.

import {
  AspecLintError,
  isPlainObject,
  type GqlNode,
  type GraphqlFacts,
  type NativeRule,
  type Range,
  type RuleDefinition,
} from "../../../core/index.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"

/** What a GraphQL rule's check gets: the facts, its options, the profile's wording and a report. */
export interface GqlCheck<O> {
  readonly facts: GraphqlFacts
  readonly options: O
  /** The run's profile is `graphql-eslint`: messages in graphql-eslint's wording. */
  readonly vendor: boolean
  /** graphql-eslint's text under its profile, else the native one. */
  say(vendor: string, native: string): string
  /** A problem at a node (its GraphAPI path) and an ESLint range. */
  report(node: GqlNode, range: Range, message: string): void
}

/** A GraphQL rule as written: its id, its options and the check. */
export interface GraphqlRuleSpec<O> {
  readonly id: string
  /** The options graphql-eslint's schema of the rule allows, with their defaults (absent: no default). */
  readonly defaults: Readonly<Record<string, unknown>>
  /** Option names the rule takes besides those of `defaults` (`naming-convention`'s selector keys). */
  readonly accepts?: (name: string) => boolean
  /** The options from a configuration's object; throws `AspecLintError("ruleset-invalid")` for an invalid one. */
  readonly read: (options: Readonly<Record<string, unknown>>) => O
  check(check: GqlCheck<O>): void
}

const DOCS = "https://the-guild.dev/graphql/eslint/rules"

/** An options error of a GraphQL rule. */
export const invalidOption = (id: string, message: string): AspecLintError =>
  new AspecLintError("ruleset-invalid", `"${id}" options: ${message}`)

const checkNames = <O>(spec: GraphqlRuleSpec<O>, options: Readonly<Record<string, unknown>>): void => {
  for (const name of Object.keys(options))
    if (!Object.hasOwn(spec.defaults, name) && spec.accepts?.(name) !== true)
      throw invalidOption(spec.id, `"${name}" is not an option of this rule`)
}

const treeRule = <O>(spec: GraphqlRuleSpec<O>, options: O, vendor: boolean): RuleDefinition => ({
  id: spec.id,
  severity: "warn",
  families: ["graphapi"],
  kinds: ["gql:Document"],
  visit(_node, ctx) {
    const facts = ctx.adapterFacts?.("graphapi")
    if (facts === undefined) return
    spec.check({
      facts,
      options,
      vendor,
      say: (vendorText, native) => (vendor ? vendorText : native),
      report: (node, range, message) => ctx.report({ message, at: facts.pathOf(node), range }),
    })
  },
})

/** The catalog implementation of a GraphQL rule (both profiles, GraphAPI documents only). */
export const graphqlRule = <O>(spec: GraphqlRuleSpec<O>): NativeRuleImplementation => ({
  profiles: ["native", "graphql-eslint"],
  families: ["graphapi"],
  defaults: spec.defaults,
  pins: {},
  create(request: NativeRuleRequest): NativeRule {
    checkNames(spec, request.options)
    const options = spec.read(request.options)
    return {
      type: "native",
      name: spec.id,
      description: null,
      message: null,
      severity: 1,
      recommended: true,
      formats: null,
      documentationUrl: `${DOCS}/${spec.id}`,
      on: [],
      needs: "raw",
      options: request.options,
      families: ["graphapi"],
      tree: treeRule(spec, options, request.profile === "graphql-eslint"),
    }
  },
})

// ---------------------------------------------------------------------------------------------------------------
// Option readers
// ---------------------------------------------------------------------------------------------------------------

/** An option that must be a boolean (default when absent). */
export const booleanOption = (
  id: string,
  options: Readonly<Record<string, unknown>>,
  name: string,
  fallback: boolean,
) => {
  const value = options[name]
  if (value === undefined) return fallback
  if (typeof value !== "boolean") throw invalidOption(id, `"${name}" must be a boolean`)
  return value
}

/** True for an array of strings. */
export const isStrings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string")

/** An option that must be an array of strings (undefined when absent). */
export const stringsOption = (
  id: string,
  options: Readonly<Record<string, unknown>>,
  name: string,
): readonly string[] | undefined => {
  const value = options[name]
  if (value === undefined) return undefined
  if (!isStrings(value)) throw invalidOption(id, `"${name}" must be an array of strings`)
  return value
}

/** An option that must be one of some strings (undefined when absent). */
export const enumOption = <T extends string>(
  id: string,
  options: Readonly<Record<string, unknown>>,
  name: string,
  values: readonly T[],
): T | undefined => {
  const value = options[name]
  if (value === undefined) return undefined
  const found = values.find((item) => item === value)
  if (found === undefined) throw invalidOption(id, `"${name}" must be one of ${values.join(", ")}`)
  return found
}

/** An option that must be an object (undefined when absent). */
export const objectOption = (
  id: string,
  options: Readonly<Record<string, unknown>>,
  name: string,
): Readonly<Record<string, unknown>> | undefined => {
  const value = options[name]
  if (value === undefined) return undefined
  if (!isPlainObject(value)) throw invalidOption(id, `"${name}" must be an object`)
  return value
}

/** Option defaults: the given ones, and each of `names` without a default. */
export const defaultsOf = (
  given: Readonly<Record<string, unknown>>,
  names: readonly string[],
): Readonly<Record<string, unknown>> => {
  const out: Record<string, unknown> = { ...given }
  for (const name of names) out[name] = undefined
  return out
}

/** A rule without options. */
export const noOptions = (): undefined => undefined
