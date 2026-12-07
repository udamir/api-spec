// Compiles a Spectral-style ruleset definition (rules with `given` aliases, functions named) into the ruleset IR of
// @api-spec/lint-core, as spectral-core 1.24.1's `Ruleset` and `Rule` build a ruleset that nothing extends: rule formats
// default to the ruleset's, severities to warn, `recommended` and `resolved` to true, documentation URLs to the
// ruleset's with `#<rule>`; non-recommended rules are disabled (Spectral's `recommended` severity of a ruleset).

import {
  AspecLintError,
  toSeverity,
  type Format,
  type RuleFunction,
  type SpectralRule,
  type ThenClause,
} from "@api-spec/lint-core"
import { type Aliases, type FormatWorlds, givenTargets } from "./aliases.ts"
import type { BuiltinRuleset, RuleDefinition, RulesetDefinition, ThenDefinition } from "./types.ts"

export type FunctionRegistry = Readonly<Record<string, RuleFunction>>

interface Context {
  readonly definition: RulesetDefinition
  readonly aliases: Aliases
  readonly functions: FunctionRegistry
  readonly worlds: FormatWorlds
}

const isList = <T>(value: T | readonly T[]): value is readonly T[] => Array.isArray(value)

const asList = <T>(value: T | readonly T[]): readonly T[] => (isList(value) ? value : [value])

const thenClause = (then: ThenDefinition, functions: FunctionRegistry): ThenClause => {
  const fn = Object.hasOwn(functions, then.function) ? functions[then.function] : undefined
  if (fn === undefined) throw new AspecLintError("ruleset-invalid", `Function "${then.function}" is not defined`)
  return {
    ...(then.field === undefined ? {} : { field: then.field }),
    function: fn,
    functionName: fn.name,
    ...(then.functionOptions === undefined ? {} : { functionOptions: then.functionOptions }),
  }
}

/** The worlds a rule runs in: those with one of its formats. */
const worldsOf = (formats: readonly Format[], worlds: FormatWorlds): FormatWorlds =>
  worlds.filter((world) => world.some((format) => formats.includes(format)))

const documentationUrl = (name: string, rule: RuleDefinition, definition: RulesetDefinition): string | null =>
  rule.documentationUrl ?? (definition.documentationUrl === undefined ? null : `${definition.documentationUrl}#${name}`)

const compileRule = (name: string, rule: RuleDefinition, context: Context): SpectralRule => {
  const formats = rule.formats ?? context.definition.formats
  const recommended = rule.recommended !== false
  return {
    type: "spectral",
    name,
    description: rule.description ?? null,
    message: rule.message ?? null,
    severity: rule.severity === undefined ? 1 : toSeverity(rule.severity),
    enabled: recommended,
    recommended,
    formats,
    documentationUrl: documentationUrl(name, rule, context.definition),
    given: givenTargets(context.aliases, asList(rule.given), worldsOf(formats, context.worlds)),
    // oxlint-disable-next-line unicorn/no-thenable -- the IR names the clauses `then`, as Spectral does
    then: asList(rule.then).map((then) => thenClause(then, context.functions)),
    resolved: rule.resolved !== false,
  }
}

/** Spectral's registered formats: the ruleset's, then those of its rules, each once. */
const rulesetFormats = (definition: RulesetDefinition): Format[] => [
  ...new Set([...definition.formats, ...Object.values(definition.rules).flatMap((rule) => rule.formats ?? [])]),
]

export interface BuiltinCompileOptions {
  readonly name: string
  readonly definition: RulesetDefinition
  readonly functions: FunctionRegistry
  /** The format sets documents can be detected with; scoped aliases are compiled over them. */
  readonly worlds: FormatWorlds
}

/** The IR of a ruleset definition; throws `AspecLintError("ruleset-invalid")` for unknown functions or aliases. */
export const compileBuiltinRuleset = ({
  name,
  definition,
  functions,
  worlds,
}: BuiltinCompileOptions): BuiltinRuleset => {
  const aliases = definition.aliases ?? {}
  const context: Context = { definition, aliases, functions, worlds }
  const rules = Object.fromEntries(
    Object.entries(definition.rules).map(([ruleName, rule]) => [ruleName, compileRule(ruleName, rule, context)]),
  )
  return {
    name,
    documentationUrl: definition.documentationUrl ?? null,
    aliases,
    definition,
    rules,
    formats: rulesetFormats(definition),
    parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
    locationOverrides: [],
  }
}
