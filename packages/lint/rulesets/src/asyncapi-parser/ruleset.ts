// parser-js's own AsyncAPI rules as catalog implementations (C11; D-52, D-53: parser-js's ids are aliases of catalog
// rules, no separate ruleset name). The rule table is compiled on the first request for one of its rules and the
// functions (`@api-spec/lint-functions/asyncapi-parser`) are imported on their first call, so a lint without these rules
// loads none of them (design P7).

import type { Rule, RuleFunction } from "@api-spec/lint-core"
import { ANY_INPUT, checked, coreFunctions, defineFunction } from "@api-spec/lint-functions"
import type * as Parser from "@api-spec/lint-functions/asyncapi-parser"
import type {
  CatalogAlias,
  CatalogRule,
  ImplementationProvider,
  ImplementationRequest,
  ImplementedRule,
} from "../catalog/types.ts"
import { compileBuiltinRuleset, type FunctionRegistry } from "../compile.ts"
import { lazyFunction } from "../lazy.ts"
import type { BuiltinRuleset } from "../types.ts"
import { FORMAT_WORLDS } from "../worlds.ts"
import { ASYNCAPI_PARSER_DEFINITION } from "./definition.ts"

/** The catalog vendor whose aliases are parser-js's rule ids. */
const VENDOR = "asyncapi-parser"

type Name = keyof typeof Parser.asyncApiParserFunctions

const NAMES = [
  "asyncApiParserCheckId",
  "asyncApiParserMessageExamples",
  "asyncApiParserOperationMessagesUnambiguity",
  "asyncApiParserUnusedSecuritySchemes",
] as const satisfies readonly Name[]

/** A stand-in with the function's Spectral name and options validator (the anonymous one has no name). */
export const stub = (name: Name): RuleFunction => {
  if (name === "asyncApiParserCheckId")
    return defineFunction(
      {
        name: "checkId",
        input: ANY_INPUT,
        options: checked<object>({
          type: "object",
          properties: { idField: { type: "string", enum: ["operationId", "messageId"] } },
        }),
      },
      () => undefined,
    )
  const spectralName = name === "asyncApiParserMessageExamples" ? "" : name.slice("asyncApiParser".length)
  return defineFunction(
    { name: spectralName.charAt(0).toLowerCase() + spectralName.slice(1), input: ANY_INPUT, options: null },
    () => undefined,
  )
}

/** The parser-js functions by name, each loading `@api-spec/lint-functions/asyncapi-parser` on its first call. */
export const asyncApiParserFunctions = (): FunctionRegistry =>
  Object.freeze(
    Object.fromEntries(
      NAMES.map((name) => [
        name,
        lazyFunction(
          stub(name),
          async () => (await import("@api-spec/lint-functions/asyncapi-parser")).asyncApiParserFunctions[name],
        ),
      ]),
    ),
  )

let compiled: BuiltinRuleset | undefined

/**
 * parser-js's rules that `spectral:asyncapi` has no equivalent for, as compiled IR by parser-js's rule id (with
 * parser-js's severities and `recommended` flags), compiled once. Not a preset: the catalog selects them by alias.
 */
export const asyncApiParserRuleset = (): BuiltinRuleset => {
  compiled ??= compileBuiltinRuleset({
    name: VENDOR,
    definition: ASYNCAPI_PARSER_DEFINITION,
    functions: { ...coreFunctions, ...asyncApiParserFunctions() },
    worlds: FORMAT_WORLDS,
  })
  return compiled
}

/** The ids of the rules `asyncApiParserRuleset` has (without compiling it). */
export const ASYNCAPI_PARSER_RULE_IDS: readonly string[] = Object.keys(ASYNCAPI_PARSER_DEFINITION.rules)

/** The native rule of a parser-js-only check is parser-js's behaviour (design 15: `behaviour: asyncapi-parser`). */
const nativeIsParser = (rule: CatalogRule): boolean =>
  rule.native === null ? rule.aliases.every((alias) => alias.vendor === VENDOR) : rule.native.behaviour === VENDOR

/** The parser-js aliases that serve a request: the alias it was written as, or every one for the native profile. */
const servingAliases = ({ rule, setting }: ImplementationRequest): CatalogAlias[] => {
  const own = rule.aliases.filter((alias) => alias.vendor === VENDOR && ASYNCAPI_PARSER_RULE_IDS.includes(alias.id))
  if (setting.profile === "spectral" && setting.origin.vendor === VENDOR)
    return own.filter((alias) => alias.id === setting.origin.alias)
  return setting.profile === "native" && nativeIsParser(rule) ? own : []
}

const facetsMatch = ({ facets: own }: CatalogAlias, facets: readonly (string | null)[]): boolean =>
  own === null || facets.some((facet) => facet === null || own.includes(facet))

/**
 * fast-lint's wording of the parser-js rules that serve the native profile (`docs/rule-messages.md`, D-75), as message
 * templates of the compiled rules; a setting written as a parser-js id keeps parser-js's text.
 */
export const NATIVE_MESSAGES: Readonly<Record<string, string>> = {
  "asyncapi-id": 'AsyncAPI document has no "id"',
  "asyncapi-defaultContentType": 'AsyncAPI document has no "defaultContentType"',
  "asyncapi2-message-messageId": 'Message has no "messageId"',
  "asyncapi3-operation-messages-from-referred-channel": "Message is not one of the messages of the operation's channel",
  "asyncapi3-required-operation-channel-unambiguity":
    'Operation "channel" does not reference a channel of the root "channels"',
  "asyncapi3-required-channel-servers-unambiguity": 'Channel server does not reference a server of the root "servers"',
}

const natives = new WeakMap<Rule, Rule>()

/** The rule with fast-lint's message under the native profile (one copy per compiled rule). */
const nativeWording = (id: string, rule: Rule): Rule => {
  const message = Object.hasOwn(NATIVE_MESSAGES, id) ? NATIVE_MESSAGES[id] : undefined
  if (message === undefined) return rule
  let copy = natives.get(rule)
  if (copy === undefined) {
    copy = { ...rule, message }
    natives.set(rule, copy)
  }
  return copy
}

/**
 * The provider of parser-js's own rules: a setting written as a parser-js id (which runs under the `spectral`
 * profile, D-54) gets parser-js's rule for the versions the alias and the request share, and the native profile of
 * a rule whose native behaviour is parser-js's gets them too. Parser-js ids of checks that `spectral:asyncapi` has
 * are served by `spectralImplementation`; the two never cover the same cells.
 */
export const asyncApiParserImplementation = (): ImplementationProvider => (request) => {
  const aliases = servingAliases(request)
  if (aliases.length === 0) return []
  const rules = Object.entries(asyncApiParserRuleset().rules)
  return aliases.flatMap((alias): ImplementedRule[] => {
    const versions = alias.versions.filter((version) => request.versions.includes(version))
    if (versions.length === 0 || !facetsMatch(alias, request.facets)) return []
    const native = request.setting.profile === "native"
    return rules
      .filter(([id]) => id === alias.id)
      .map(([id, rule]) => ({ rule: native ? nativeWording(id, rule) : rule, versions, alias }))
  })
}
