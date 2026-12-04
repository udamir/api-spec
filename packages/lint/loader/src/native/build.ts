// Builds the IR of a native configuration: the extended built-in rulesets compiled with Spectral's `extends` semantics
// (modes, `recommended`), then each declarative rule compiled by `@fast-lint/functions/assert` and each severity setting
// applied, in file order. Errors carry the path of the offending value and its place in the file.

import type { ParserOptions, Rule, Ruleset } from "@fast-lint/core"
import { toSeverity } from "@fast-lint/core"
import { AssertionDefinitionError, declarativeRule, FORMATS } from "@fast-lint/functions/assert"
import { compileRuleset } from "../definition/compile.ts"
import { CompiledInput } from "../definition/ruleset.ts"
import type { RulesetValidationError } from "../errors.ts"
import { errorAt, type BuiltinUse, type Operation } from "./collect.ts"

const DEFAULT_PARSER_OPTIONS: ParserOptions = { duplicateKeys: 0, incompatibleValues: 0 }

const EMPTY: Ruleset = { rules: {}, formats: [], parserOptions: DEFAULT_PARSER_OPTIONS, locationOverrides: [] }

/** The built-in rulesets the configuration extends, compiled together as one Spectral `extends` list. */
export const extendBuiltins = (
  uses: readonly BuiltinUse[],
  builtins: Readonly<Record<string, Ruleset>>,
  errors: RulesetValidationError[],
): Ruleset => {
  const entries = uses.flatMap((use) => {
    const ruleset = Object.hasOwn(builtins, use.name) ? builtins[use.name] : undefined
    if (ruleset === undefined) {
      errors.push(errorAt(use.place, `unknown built-in ruleset "${use.name}"`, "invalid-extend-definition"))
      return []
    }
    const input = new CompiledInput(ruleset, use.name)
    return [use.mode === "recommended" ? input : [input, use.mode]]
  })
  return entries.length === 0 ? EMPTY : compileRuleset({ extends: entries }).ruleset
}

/** A rule with a severity setting: `off` disables it (keeping its severity), a severity sets it and enables it. */
export const withSetting = (rule: Rule, value: unknown): Rule => {
  const severity = toSeverity(value)
  return severity === -1 ? { ...rule, enabled: false } : { ...rule, severity, enabled: true }
}

/** A string or a list of strings (the schema checked them) as a list. */
const stringsOf = (value: unknown): readonly string[] | undefined =>
  typeof value === "string" ? [value] : Array.isArray(value) ? value.map(String) : undefined

const optionalString = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined)

/** Compiles a declarative rule definition (validated by the schema). */
const define = (
  operation: Extract<Operation, { kind: "define" }>,
  errors: RulesetValidationError[],
): Rule | undefined => {
  const { definition, name, place } = operation
  try {
    return declarativeRule({
      name,
      on: definition["on"],
      formats: stringsOf(definition["formats"]),
      when: definition["when"],
      // oxlint-disable-next-line unicorn/no-thenable -- the rule member `then`
      then: definition["then"],
      description: optionalString(definition["description"]),
      message: optionalString(definition["message"]),
      severity: toSeverity(definition["severity"]),
      resolved: definition["resolved"] === true,
      documentationUrl: optionalString(definition["documentationUrl"]),
      categories: stringsOf(definition["category"]),
      aliases: stringsOf(definition["aliases"]),
    })
  } catch (error) {
    /* v8 ignore next -- declarativeRule throws AssertionDefinitionError only */
    if (!(error instanceof AssertionDefinitionError)) throw error
    errors.push(errorAt({ ...place, path: [...place.path, ...error.path] }, error.message, "invalid-rule-definition"))
    return undefined
  }
}

/** Applies severity settings to the rules; a setting naming no rule is an error. */
export const applySettings = (
  rules: Record<string, Rule>,
  operations: readonly Operation[],
  errors: RulesetValidationError[],
): void => {
  for (const operation of operations) {
    if (operation.kind === "define") {
      const rule = define(operation, errors)
      if (rule !== undefined) rules[operation.name] = rule
      continue
    }
    const rule = Object.hasOwn(rules, operation.name) ? rules[operation.name] : undefined
    if (rule === undefined)
      errors.push(errorAt(operation.place, `unknown rule "${operation.name}"`, "invalid-rule-definition"))
    else rules[operation.name] = withSetting(rule, operation.value)
  }
}

/** The ruleset's formats: those of the extended rulesets, then every format declarative rules can see. */
export const formatsOf = (base: Ruleset): Ruleset["formats"] => [
  ...base.formats,
  ...Object.values(FORMATS).filter((format) => !base.formats.includes(format)),
]
