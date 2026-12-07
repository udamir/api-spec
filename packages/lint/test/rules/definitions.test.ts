// oxlint-disable unicorn/no-thenable -- rule definitions and the IR name their clauses `then`
// The compiled built-in rulesets against Spectral's own: for every rule of `oas`, `asyncapi` and `arazzo` (spectral-rulesets
// 1.23.1, loaded by spectral-core 1.24.1 as a ruleset nothing extends), in the built-in rulesets (the presets over the
// unified catalog) and in their Spectral implementations (compiled from the definitions), the name, description,
// message, severity, recommended and enabled flags, formats, documentation URL, resolved flag, `then` clauses (field,
// function, options) and, for every format set a document can be detected with, the `given` expressions the engine
// applies against `Rule#getGivenForFormats`; and the ruleset's formats, aliases and documentation URL.

import type { SpectralRule } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import {
  arazzoRuleset,
  asyncApiRuleset,
  builtinFunctions,
  builtinRulesets,
  FORMAT_WORLDS,
  oasRuleset,
  type BuiltinRuleset,
} from "../../src/rules/index.ts"
import { FUNCTION_NAMES, type Js, spectralCore, spectralRulesets, toSpectralFormats } from "./spectral.ts"

const names = (formats: Iterable<Js> | null): string[] | null =>
  formats === null ? null : [...formats].map((format: Js) => String(format.displayName))

const spectralRule = (rule: Js) => ({
  name: rule.name,
  description: rule.description,
  message: rule.message,
  severity: rule.severity,
  recommended: rule.recommended,
  enabled: rule.enabled,
  formats: names(rule.formats),
  documentationUrl: rule.documentationUrl,
  resolved: rule.resolved,
  then: rule.then.map((then: Js) => ({
    field: then.field,
    function: FUNCTION_NAMES.get(then.function),
    functionName: then.function.name,
    functionOptions: then.functionOptions,
  })),
})

/** The registry name of a function: `builtinFunctions`, or the name of a lazily loaded `spectral:arazzo` function. */
const functionName = (fn: { readonly name: string }): string | undefined =>
  Object.entries(builtinFunctions).find(([, candidate]) => candidate === fn)?.[0] ?? fn.name

const myRule = (rule: SpectralRule) => ({
  name: rule.name,
  description: rule.description,
  message: rule.message,
  severity: rule.severity,
  recommended: rule.recommended,
  enabled: rule.enabled,
  formats: names(rule.formats),
  documentationUrl: rule.documentationUrl,
  resolved: rule.resolved,
  then: rule.then.map((then) => ({
    field: then.field,
    function: functionName(then.function),
    functionName: then.functionName,
    functionOptions: then.functionOptions,
  })),
})

/** The expressions the engine applies for a format set: targets without formats or with a detected one. */
const appliedGiven = (rule: SpectralRule, world: readonly Js[]): string[] =>
  rule.given
    .filter((target) => target.formats === null || target.formats.some((format) => world.includes(format)))
    .flatMap((target) => target.expressions)

const aliasesOf = (aliases: Js): Js =>
  JSON.parse(
    JSON.stringify(aliases ?? {}, (_key, value: Js) => (typeof value === "function" ? value.displayName : value)),
  )

const builtin = (name: string): BuiltinRuleset => {
  const ruleset = builtinRulesets[name]
  if (ruleset === undefined) throw new Error(name)
  return ruleset
}

const cases: readonly [string, BuiltinRuleset, Js][] = [
  ["spectral:oas", builtin("spectral:oas"), spectralRulesets.oas],
  ["spectral:asyncapi", builtin("spectral:asyncapi"), spectralRulesets.asyncapi],
  ["spectral:arazzo", builtin("spectral:arazzo"), spectralRulesets.arazzo],
  ["spectral:oas (implementation)", oasRuleset, spectralRulesets.oas],
  ["spectral:asyncapi (implementation)", asyncApiRuleset, spectralRulesets.asyncapi],
  ["spectral:arazzo (implementation)", arazzoRuleset(), spectralRulesets.arazzo],
]

describe.each(cases)("%s equals Spectral's ruleset", (_name, mine, definition) => {
  const spectral = new spectralCore.Ruleset(definition)

  it("has the same rules, formats, aliases and documentation URL", () => {
    expect(Object.keys(mine.rules).sort()).toEqual(Object.keys(spectral.rules).sort())
    expect(names(mine.formats)).toEqual(names(spectral.formats))
    expect(aliasesOf(mine.aliases)).toEqual(aliasesOf(definition.aliases))
    expect(mine.documentationUrl).toBe(definition.documentationUrl)
    expect(mine.parserOptions).toEqual(spectral.parserOptions)
  })

  it.each(Object.keys(definition.rules))("rule %s", (ruleName) => {
    const theirs: Js = spectral.rules[ruleName]
    const rule = mine.rules[ruleName]
    if (rule?.type !== "spectral") throw new Error(`${ruleName} is not a Spectral rule`)
    expect(myRule(rule)).toEqual(spectralRule(theirs))
    for (const world of FORMAT_WORLDS) {
      const formats = toSpectralFormats(world)
      if (!theirs.matchesFormat(formats)) continue
      expect({ world: names(formats), given: appliedGiven(rule, world) }).toEqual({
        world: names(formats),
        given: theirs.getGivenForFormats(formats),
      })
    }
  })
})
