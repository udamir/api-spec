// A vacuum ruleset's own rules (`given`/`then` rule objects): compiled as Spectral rules (vacuum's rule format is
// Spectral's, plus `id`, `name`, `category`, `howToFix` and `type`, which are dropped). vacuum's format names map to
// aspec lint's; a rule whose function is not one of Spectral's core functions (vacuum's built-in Go functions, or
// JavaScript functions given with `--functions`) is left out with a note; vacuum defaults a rule to `resolved: true`.

import { getProp, isPlainObject, objectFromEntries, type Format, type Rule } from "@api-spec/lint-core"
import { coreFunctions } from "@api-spec/lint-functions"
import { compileRuleset } from "../definition/compile.ts"
import { formatsNamed } from "../migrate/formats.ts"
import { migrateRules } from "../migrate/rules.ts"

/** vacuum's format names → aspec lint's (`model/utils.go`); JSON Schema formats have none (not linted standalone). */
const FORMATS: Readonly<Record<string, string>> = {
  oas2: "oas2",
  oas3: "oas3",
  oas3_0: "oas3_0",
  oas3_1: "oas3_1",
  oas3_2: "oas3_2",
  asyncapi3: "aas3",
  asyncapi3_0: "aas3_0",
  asyncapi3_1: "aas3_1",
  arazzo: "arazzo1",
  arazzo1_0: "arazzo1_0",
  arazzo1_1: "arazzo1_1",
}

const VACUUM_MEMBERS = ["id", "name", "category", "howToFix", "type"]

export interface CustomRules {
  readonly rules: Readonly<Record<string, Rule>>
  readonly formats: readonly Format[]
  readonly notes: readonly string[]
}

/** vacuum's format names as aspec lint's (JSON Schema ones dropped). */
const formatNames = (names: unknown): string[] =>
  (Array.isArray(names) ? names : []).flatMap((name: unknown) => {
    const mapped = typeof name === "string" ? FORMATS[name] : undefined
    return mapped === undefined ? [] : [mapped]
  })

/** The functions a rule's `then` names that are not Spectral core functions. */
const unknownFunctions = (rule: unknown): string[] =>
  [getProp(rule, "then")]
    .flat()
    .map((item: unknown) => getProp(item, "function"))
    .filter((name): name is string => typeof name === "string" && !Object.hasOwn(coreFunctions, name))

/** A rule object as Spectral's compiler takes it: vacuum's formats mapped, `resolved` defaulted. */
const prepared = (rule: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const out: Record<string, unknown> = { resolved: true, ...rule }
  if ("formats" in rule) out["formats"] = formatNames(rule["formats"])
  return out
}

/** Compiles the rule objects of a vacuum ruleset; `aliases` and `formats` are the ruleset's. */
export const compileCustomRules = (
  file: string,
  definitions: ReadonlyMap<string, unknown>,
  ruleset: { readonly aliases: unknown; readonly formats: unknown },
): CustomRules => {
  const notes: string[] = []
  const rules = new Map<string, Record<string, unknown>>()
  for (const [name, rule] of definitions) {
    if (!isPlainObject(rule)) continue
    const missing = unknownFunctions(rule)
    if (missing.length > 0)
      notes.push(`vacuum rule "${name}" uses functions aspec lint does not have (not run): ${missing.join(", ")}`)
    else rules.set(name, prepared(rule))
  }
  if (rules.size === 0) return { rules: {}, formats: [], notes }
  const definition = {
    ...(ruleset.aliases === undefined ? {} : { aliases: ruleset.aliases }),
    ...(ruleset.formats === undefined ? {} : { formats: formatsNamed(formatNames(ruleset.formats)) }),
    rules: migrateRules(objectFromEntries([...rules]), new Map()),
  }
  const compiled = compileRuleset(definition, { source: file, ignoreRuleProperties: VACUUM_MEMBERS }).ruleset
  return { rules: compiled.rules, formats: compiled.formats, notes }
}
