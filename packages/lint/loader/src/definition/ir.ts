// A compiled Spectral ruleset as the IR of `@api-spec/lint-core` (`Ruleset`): rules with `enabled` (Spectral's
// `Rule#enabled`), `given` targets per format, `then` clauses with their functions, the formats, the parser options
// of the top definition and the location overrides of one document.

import {
  isObject,
  setOwn,
  type Format,
  type LocationOverride,
  type ParserOptions,
  type Rule,
  type RuleFunction,
  type Ruleset,
  type SpectralRule,
  type ThenClause,
} from "@api-spec/lint-core"
import { GivenCompiler } from "./given.ts"
import { spectralSeverity, type RuleState, type ThenItem } from "./rule.ts"
import type { CompiledRuleset } from "./ruleset.ts"

const DEFAULT_PARSER_OPTIONS: ParserOptions = { duplicateKeys: 0, incompatibleValues: 0 }

const parserOptionsOf = (definition: Readonly<Record<string, unknown>>): ParserOptions => {
  const options = definition["parserOptions"]
  if (!isObject(options)) return DEFAULT_PARSER_OPTIONS
  const value = (name: keyof ParserOptions): ParserOptions[keyof ParserOptions] =>
    options[name] === undefined ? DEFAULT_PARSER_OPTIONS[name] : spectralSeverity(options[name])
  return { duplicateKeys: value("duplicateKeys"), incompatibleValues: value("incompatibleValues") }
}

const isRuleFunction = (value: unknown): value is RuleFunction => typeof value === "function"

/** One `then` item; validation guarantees a function. */
const clause = (then: ThenItem): ThenClause => {
  const fn = then.function
  /* v8 ignore next -- validation guarantees a function (spectral-core's "Function is not defined") */
  if (!isRuleFunction(fn)) throw new TypeError("Function is not defined")
  return {
    ...(typeof then.field === "string" ? { field: then.field } : {}),
    function: fn,
    functionName: fn.name,
    ...(then.functionOptions === undefined ? {} : { functionOptions: then.functionOptions }),
  }
}

const spectralRule = (rule: RuleState, given: GivenCompiler): SpectralRule => ({
  type: "spectral",
  name: rule.name,
  ...(rule.code === undefined ? {} : { code: rule.code }),
  ...(rule.canonical === undefined ? {} : { canonical: rule.canonical }),
  description: rule.description,
  message: rule.message,
  severity: rule.severity,
  enabled: rule.enabled || rule.pointerOverridden,
  recommended: rule.recommended,
  formats: rule.formats,
  documentationUrl: rule.documentationUrl,
  given:
    rule.targets ??
    (rule.aliasSource.hasComplexAliases
      ? given.targets(rule.aliasSource.aliases, rule.given)
      : [{ formats: null, expressions: rule.given }]),
  // oxlint-disable-next-line unicorn/no-thenable -- the IR names the clauses `then`, as Spectral does
  then: rule.clauses.map(clause),
  resolved: rule.resolved,
})

const toRule = (rule: RuleState, given: GivenCompiler): Rule => {
  if (rule.native === undefined) return spectralRule(rule, given)
  return {
    ...rule.native,
    description: rule.description,
    message: rule.message,
    severity: rule.severity,
    enabled: rule.enabled || rule.pointerOverridden,
    recommended: rule.recommended,
    formats: rule.formats,
    documentationUrl: rule.documentationUrl,
  }
}

/** The IR of a compiled ruleset, with the location overrides of one document. */
export const toIR = (compiled: CompiledRuleset, locationOverrides: readonly LocationOverride[]): Ruleset => {
  const known: ReadonlySet<Format> = new Set(compiled.formats)
  const given = new GivenCompiler(known)
  const rules: Record<string, Rule> = {}
  for (const rule of Object.values(compiled.rules)) setOwn(rules, rule.name, toRule(rule, given))
  return {
    rules,
    formats: [...compiled.formats],
    parserOptions: parserOptionsOf(compiled.definition),
    locationOverrides,
  }
}
