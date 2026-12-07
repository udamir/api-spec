// The `@stoplight/spectral-rulesets` facade: `oas`, `asyncapi` and `arazzo` as Spectral ruleset
// definitions built from the compiled built-in rulesets of `@api-spec/lint-rulesets`, so a JavaScript ruleset can extend
// them, read their rules and change them (IBM's ruleset sets `oas.rules[...].formats`) as with Spectral's objects.
// Each `given` target of a rule becomes a scoped alias with one target, which applies exactly when the target does.

import { setOwn, type Format, type Rule, type Ruleset, type SpectralRule, type ThenClause } from "@api-spec/lint-core"
import { builtinRulesets, type BuiltinRuleset } from "@api-spec/lint-rulesets"

type Definition = Record<string, unknown>

const NAMES: Readonly<Record<string, string>> = {
  oas: "spectral:oas",
  asyncapi: "spectral:asyncapi",
  arazzo: "spectral:arazzo",
}

const thenItem = (then: ThenClause): Definition => ({
  ...(then.field === undefined ? {} : { field: then.field }),
  function: then.function,
  ...(then.functionOptions === undefined ? {} : { functionOptions: then.functionOptions }),
})

/** `given` and the aliases it needs: plain expressions for targets without formats, one scoped alias per other target. */
const givenOf = (rule: SpectralRule, aliases: Definition): string[] =>
  rule.given.flatMap((target) => {
    if (target.formats === null) return [...target.expressions]
    const name = `FastLintTarget${Object.keys(aliases).length}`
    aliases[name] = { targets: [{ formats: [...target.formats], given: [...target.expressions] }] }
    return [`#${name}`]
  })

const optional = (name: string, value: string | null): Definition => (value === null ? {} : { [name]: value })

const ruleDefinition = (rule: Rule, aliases: Definition): Definition | undefined => {
  if (rule.type !== "spectral") return undefined
  return {
    ...optional("description", rule.description),
    ...optional("message", rule.message),
    ...optional("documentationUrl", rule.documentationUrl),
    severity: rule.severity,
    recommended: rule.recommended,
    ...(rule.formats === null ? {} : { formats: [...rule.formats] }),
    resolved: rule.resolved,
    given: givenOf(rule, aliases),
    // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
    then: rule.then.map(thenItem),
  }
}

/** A Spectral definition of a compiled ruleset (native rules have no Spectral form and are left out). */
export const toDefinition = (ruleset: Ruleset): Definition => {
  const aliases: Definition = {}
  const rules: Record<string, unknown> = {}
  for (const rule of Object.values(ruleset.rules)) {
    const definition = ruleDefinition(rule, aliases)
    if (definition !== undefined) setOwn<unknown>(rules, rule.name, definition)
  }
  const formats: Format[] = [...ruleset.formats]
  return Object.keys(aliases).length === 0 ? { formats, rules } : { formats, aliases, rules }
}

const definitions = new WeakMap<Ruleset, Definition>()

/** The definition of a built-in ruleset, built once (the same object for every import, as Spectral's module). */
const definitionOf = (ruleset: Ruleset): Definition => {
  const existing = definitions.get(ruleset)
  if (existing !== undefined) return existing
  const definition = toDefinition(ruleset)
  definitions.set(ruleset, definition)
  return definition
}

/** The built-in ruleset, read on first access of its member (`spectral:arazzo` is compiled when first read). */
const memberOf = (name: string) => ({
  enumerable: true,
  get: (): Definition => {
    const ruleset: BuiltinRuleset | undefined = builtinRulesets[name]
    /* v8 ignore next -- only names of `builtinRulesets` become members */
    if (ruleset === undefined) throw new Error(`no built-in ruleset ${name}`)
    return definitionOf(ruleset)
  },
})

/** The members of `@stoplight/spectral-rulesets` the facade provides (those built in), built on first access. */
export const spectralRulesets: Readonly<Record<string, unknown>> = Object.defineProperties(
  {},
  Object.fromEntries(
    Object.entries(NAMES)
      .filter(([, name]) => Object.hasOwn(builtinRulesets, name))
      .map(([member, name]) => [member, memberOf(name)]),
  ),
)
