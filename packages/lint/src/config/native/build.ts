// Builds the IR of a native configuration: the extended presets merged in order (each with its mode: `recommended`
// and `all` enable its rules, `off` disables them), then each declarative rule compiled by `src/rules/assert` and each
// severity setting applied, in file order. Errors carry the path of the offending value and its place in the file.

import type { ParserOptions, Rule, Ruleset } from "../../core/index.ts"
import { toSeverity } from "../../core/index.ts"
import { AssertionDefinitionError, declarativeRule, FAMILY_FORMATS, FORMATS } from "../../rules/index.ts"
import type { ConfigError } from "../errors.ts"
import { errorAt, type BuiltinUse, type Operation } from "./collect.ts"
import { moduleRule } from "./modules.ts"
import { applyPresetSetting, isPresetRule } from "./presets.ts"

const DEFAULT_PARSER_OPTIONS: ParserOptions = { duplicateKeys: 0 }

const EMPTY: Ruleset = { rules: {}, formats: [], parserOptions: DEFAULT_PARSER_OPTIONS, locationOverrides: [] }

/** A rule of an extended preset under the `extends` mode. */
const extendedRule = (rule: Rule, mode: BuiltinUse["mode"]): Rule => ({
  ...rule,
  enabled: mode === "all" || (mode === "recommended" && rule.recommended),
})

/**
 * The presets the configuration extends, merged in order: a later preset's rule replaces an earlier one of the same
 * name, formats are joined, the parser options are the last preset's (presets and ruleset files of external tools are
 * taken out before, `./tools.ts`).
 */
export const extendBuiltins = (
  uses: readonly BuiltinUse[],
  builtins: Readonly<Record<string, Ruleset>>,
  errors: ConfigError[],
): Ruleset => {
  let merged = EMPTY
  for (const use of uses) {
    const ruleset = Object.hasOwn(builtins, use.name) ? builtins[use.name] : undefined
    if (ruleset === undefined) {
      errors.push(errorAt(use.place, `unknown built-in ruleset "${use.name}"`, "invalid-extends"))
      continue
    }
    const rules: Record<string, Rule> = { ...merged.rules }
    for (const rule of Object.values(ruleset.rules)) rules[rule.name] = extendedRule(rule, use.mode)
    const formats = [...merged.formats, ...ruleset.formats.filter((format) => !merged.formats.includes(format))]
    merged = { ...ruleset, rules, formats }
  }
  return merged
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
const define = (operation: Extract<Operation, { kind: "define" }>, errors: ConfigError[]): Rule | undefined => {
  const { definition, name, place } = operation
  try {
    return declarativeRule({
      name,
      on: definition["on"],
      kinds: definition["kinds"],
      paths: definition["paths"],
      follow: definition["follow"],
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
    errors.push(errorAt({ ...place, path: [...place.path, ...error.path] }, error.message, "invalid-rule"))
    return undefined
  }
}

/**
 * A rule definition: a module's tree rule (`rule`: `loadRuleModules` gives it to every `module:` definition and drops
 * one whose module did not load, so no module definition comes here without it), or declarative.
 */
const defineOne = (operation: Extract<Operation, { kind: "define" }>, errors: ConfigError[]) =>
  operation.rule === undefined ? define(operation, errors) : moduleRule(operation, operation.rule)

/**
 * The rules a setting names: the rule of that name (with the further specs of a native catalog id, `x#2`, …), else
 * every rule with that result code.
 */
export const namedRules = (rules: Readonly<Record<string, Rule>>, name: string): Rule[] => {
  const rule = Object.hasOwn(rules, name) ? rules[name] : undefined
  if (rule === undefined) return Object.values(rules).filter((item) => item.code === name)
  if (!isPresetRule(rule)) return [rule]
  return Object.values(rules).filter((item) => item === rule || (isPresetRule(item) && item.code === name))
}

/**
 * Applies the operations to the rules: definitions compile, settings change the rules they name. A setting naming no
 * rule goes to `unknown` (a catalog id, resolved by the caller, or an unknown rule).
 */
export const applySettings = (
  rules: Record<string, Rule>,
  operations: readonly Operation[],
  errors: ConfigError[],
  unknown: Operation[],
): void => {
  for (const operation of operations) {
    if (operation.kind === "define") {
      const rule = defineOne(operation, errors)
      if (rule !== undefined) rules[operation.name] = rule
      continue
    }
    const named = namedRules(rules, operation.name)
    for (const rule of named)
      rules[rule.name] = isPresetRule(rule)
        ? applyPresetSetting(rule, operation, errors)
        : withSetting(rule, operation.value)
    if (named.length === 0) unknown.push(operation)
    else if (operation.options !== undefined && !named.every(isPresetRule))
      errors.push(errorAt(operation.place, "options are accepted for catalog rules only", "invalid-rule"))
  }
}

/** The `unknown rule` error of a setting. */
export const unknownRule = (operation: Operation, message = `unknown rule "${operation.name}"`): ConfigError =>
  errorAt(operation.place, message, "invalid-rule")

/**
 * The ruleset's formats: those of the extended rulesets, then every format declarative rules can see but GraphAPI
 * (registered for GraphAPI documents only, `forGraphapi`, so "unrecognized format" messages do not name it).
 */
export const formatsOf = (base: Ruleset): Ruleset["formats"] => [
  ...base.formats,
  ...[...new Set([...Object.values(FAMILY_FORMATS).flat(), ...Object.values(FORMATS)])].filter(
    (format) => format !== FORMATS["graphapi"] && !base.formats.includes(format),
  ),
]
