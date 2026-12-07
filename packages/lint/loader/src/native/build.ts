// Builds the IR of a native configuration: the extended built-in rulesets compiled with Spectral's `extends` semantics
// (modes, `recommended`), then each declarative rule compiled by `@api-spec/lint-functions/assert` and each severity setting
// applied, in file order. Errors carry the path of the offending value and its place in the file.

import type { ParserOptions, Rule, Ruleset } from "@api-spec/lint-core"
import { toSeverity } from "@api-spec/lint-core"
import {
  AssertionDefinitionError,
  declarativeRule,
  FORMATS,
  RedoclyAssertionError,
  redoclyRule,
  type RedoclyVersion,
} from "@api-spec/lint-functions/assert"
import { compileRuleset } from "../definition/compile.ts"
import { CompiledInput } from "../definition/ruleset.ts"
import type { RulesetValidationError } from "../errors.ts"
import { errorAt, type BuiltinUse, type Operation } from "./collect.ts"
import { moduleRule } from "./modules.ts"

const DEFAULT_PARSER_OPTIONS: ParserOptions = { duplicateKeys: 0, incompatibleValues: 0 }

const EMPTY: Ruleset = { rules: {}, formats: [], parserOptions: DEFAULT_PARSER_OPTIONS, locationOverrides: [] }

/**
 * The built-in and Spectral rulesets the configuration extends, compiled together as one Spectral `extends` list
 * (`rulesets`: the Spectral rulesets by path, loaded; one that failed to load is left out).
 */
export const extendBuiltins = (
  uses: readonly BuiltinUse[],
  builtins: Readonly<Record<string, Ruleset>>,
  errors: RulesetValidationError[],
  rulesets: ReadonlyMap<string, Ruleset> = new Map(),
): Ruleset => {
  const entries = uses.flatMap((use) => {
    const builtin = Object.hasOwn(builtins, use.name) ? builtins[use.name] : undefined
    const ruleset = use.kind === "ruleset" ? rulesets.get(use.name) : builtin
    if (ruleset === undefined) {
      if (use.kind === "builtin")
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

/** Redocly's spec versions: what a `dialect: redocly` rule without `versions` is configured for. */
export const REDOCLY_VERSIONS: readonly RedoclyVersion[] = [
  "oas2",
  "oas3_0",
  "oas3_1",
  "oas3_2",
  "async2",
  "async3",
  "arazzo1",
]

const isVersion = (value: unknown): value is RedoclyVersion => REDOCLY_VERSIONS.some((version) => version === value)

/**
 * A Redocly configurable rule written in `aspec-lint.yaml` (`dialect: redocly`, what `aspec lint convert` writes for
 * `rule/…` of a `redocly.yaml`): compiled by the Redocly dialect as `redocly.yaml`'s rules are, with Redocly's messages
 * and locations, for the spec versions of `versions` (default: all). A rule whose severity is `off` compiles to none.
 */
const defineRedocly = (
  operation: Extract<Operation, { kind: "define" }>,
  errors: RulesetValidationError[],
): Rule | undefined => {
  const { dialect: _dialect, versions, ...definition } = operation.definition
  try {
    const list = Array.isArray(versions) ? versions.filter(isVersion) : REDOCLY_VERSIONS
    return redoclyRule({ id: operation.name, definition, versions: list }).rule
  } catch (error) {
    /* v8 ignore next -- redoclyRule throws RedoclyAssertionError only */
    if (!(error instanceof RedoclyAssertionError)) throw error
    errors.push(errorAt(operation.place, error.message, "invalid-rule-definition"))
    return undefined
  }
}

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
      kinds: definition["kinds"],
      paths: definition["paths"],
      follow: definition["follow"],
      dialect: definition["dialect"],
      formats: stringsOf(definition["formats"]) ?? stringsOf(operation.formats),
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

/**
 * A rule definition: a module's tree rule (`rule`: `loadRuleModules` gives it to every `module:` definition and drops
 * one whose module did not load, so no module definition comes here without it), a Redocly configurable rule, or
 * declarative.
 */
const defineOne = (operation: Extract<Operation, { kind: "define" }>, errors: RulesetValidationError[]) => {
  if (operation.rule !== undefined) return moduleRule(operation, operation.rule)
  return operation.definition["dialect"] === "redocly" ? defineRedocly(operation, errors) : define(operation, errors)
}

/** The rules a setting names: the rule of that name, else every rule with that result code (`x`, `x#2`, …). */
export const namedRules = (rules: Readonly<Record<string, Rule>>, name: string): Rule[] => {
  const rule = Object.hasOwn(rules, name) ? rules[name] : undefined
  return rule === undefined ? Object.values(rules).filter((item) => item.code === name) : [rule]
}

/**
 * A setting with options of native catalog rules an extended preset compiled (their options come from the catalog's
 * implementations, so the catalog compiles the setting, as a layer).
 */
export const setsPresetOptions = (rules: Readonly<Record<string, Rule>>, operation: Operation): boolean => {
  if (operation.kind !== "set" || operation.options === undefined) return false
  const named = namedRules(rules, operation.name)
  return named.length > 0 && named.every((rule) => rule.type === "native" && rule.canonical !== undefined)
}

/**
 * Applies the operations to the rules: definitions compile, settings change the rules they name. A setting naming no
 * rule goes to `unknown` (a catalog id, resolved by the caller, or an unknown rule).
 */
export const applySettings = (
  rules: Record<string, Rule>,
  operations: readonly Operation[],
  errors: RulesetValidationError[],
  unknown: Operation[],
): void => {
  for (const operation of operations) {
    if (operation.kind === "define") {
      const rule = defineOne(operation, errors)
      if (rule !== undefined) rules[operation.name] = rule
      continue
    }
    const named = namedRules(rules, operation.name)
    if (setsPresetOptions(rules, operation)) unknown.push(operation)
    else {
      for (const rule of named) rules[rule.name] = withSetting(rule, operation.value)
      if (named.length === 0) unknown.push(operation)
      else if (operation.options !== undefined)
        errors.push(errorAt(operation.place, "options are accepted for catalog rules only", "invalid-rule-definition"))
    }
  }
}

/** The `unknown rule` error of a setting. */
export const unknownRule = (
  operation: Operation,
  message = `unknown rule "${operation.name}"`,
): RulesetValidationError => errorAt(operation.place, message, "invalid-rule-definition")

/**
 * The ruleset's formats: those of the extended rulesets, then every format declarative rules can see but GraphAPI
 * (registered for GraphAPI documents only, `forGraphapi`, so "unrecognized format" messages do not name it).
 */
export const formatsOf = (base: Ruleset): Ruleset["formats"] => [
  ...base.formats,
  ...Object.values(FORMATS).filter((format) => format !== FORMATS["graphapi"] && !base.formats.includes(format)),
]
