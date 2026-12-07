// The conversions of what is not a Spectral rule: Redocly configurable rules (`dialect: redocly`), the catalog rules a
// vendor file sets (kept with the import, or set by canonical id with `native`), and ESLint configurations with
// graphql-eslint (catalog ids with graphql-eslint's options; settings aspec lint cannot run are dropped).

import { relative } from "node:path"
import { isPlainObject, type NativeRule } from "@api-spec/lint-core"
import { redoclySource } from "@api-spec/lint-functions/assert"
import type { MigrationResult, ReportRule, RuleMigration } from "@api-spec/lint-loader"
import type { ConvertResult, RuleConversion } from "./types.ts"

/** A file as the report names it (relative to the working directory). */
export const shown = (cwd: string, file: string): string => relative(cwd, file)

/** A rule's conversion, and the definition `aspec-lint.yaml` gets when it is written. */
export interface Converted {
  readonly conversion: RuleConversion
  readonly definition?: Readonly<Record<string, unknown>>
}

/** A rule the import keeps (on the fallback route), with why. */
export const kept = (
  rule: string,
  source: string,
  fidelity: RuleConversion["fidelity"],
  reason: string,
): Converted => ({
  conversion: { rule, source, route: "fallback", fidelity, reason, output: `import: ${source}` },
})

/**
 * A Redocly configurable rule (`rule/…`) as a `dialect: redocly` rule of `aspec-lint.yaml`: the same definition compiled
 * by the same Redocly dialect, for the same spec versions, so its results are Redocly's by construction. Rules that
 * call plugin assertion functions, or that versions configure differently (`rule/x#2`), stay with the import.
 */
export const redoclyConversion = (rule: NativeRule, source: string): Converted => {
  const redocly = redoclySource(rule)
  const refuse = (reason: string): Converted => kept(rule.name, source, "not convertible", reason)
  // native rules of vendor files are the Redocly dialect's (plugin rules are reported as not run, never compiled)
  /* v8 ignore next */
  if (redocly === undefined) return refuse("a native rule of a vendor configuration stays with its import")
  if (redocly.custom) return refuse("it calls plugin assertion functions, which stay with their plugins")
  if (rule.name !== redocly.id) return refuse("spec versions configure it differently")
  return {
    conversion: {
      rule: rule.name,
      source,
      route: "tree",
      fidelity: "exact",
      reason: "Redocly dialect",
      output: "aspec-lint.yaml",
    },
    definition: { dialect: "redocly", versions: redocly.versions, ...redocly.definition },
  }
}

/**
 * How a catalog rule set natively (`native`, `migrate --native`) was migrated: by its canonical id, with the vendor's
 * behaviour as options; results change by what `migrate` lists (codes, wording), so the level is approximate.
 */
const nativeConversion = (conversion: RuleConversion, migrated: RuleMigration | undefined): RuleConversion => {
  if (migrated === undefined || !migrated.native) return conversion
  const reason = ["aspec lint's native implementation", ...migrated.differences].join("; ")
  return {
    ...conversion,
    rule: migrated.rule,
    output: "aspec-lint.yaml",
    fidelity: "approximate",
    reason,
  }
}

/**
 * The catalog rules the vendor files set: run by their catalog implementations (the vendor's profile) through the
 * import, or set by canonical id (`native`). One row per rule id and file.
 */
export const catalogConversions = (
  catalog: readonly ReportRule[],
  migrated: readonly RuleMigration[],
  cwd: string,
): RuleConversion[] => {
  const rows = new Map<string, RuleConversion>()
  for (const rule of catalog.filter((item) => item.winner.enabled)) {
    const source = shown(cwd, rule.winner.layer)
    const conversion: RuleConversion = {
      rule: rule.winner.id,
      source,
      route: "catalog",
      fidelity: "exact",
      output: `import: ${source}`,
    }
    const key = `${rule.winner.id} ${source}`
    if (!rows.has(key))
      rows.set(
        key,
        nativeConversion(
          conversion,
          migrated.find((item) => item.rule === rule.rule),
        ),
      )
  }
  return [...rows.values()]
}

const NOT_MIGRATED = /^(\S+) is not migrated: (.*)$/

/**
 * An ESLint configuration's graphql-eslint settings (stage TG's migration): the rules and presets as catalog ids with
 * graphql-eslint's options; settings aspec lint cannot run (esquery selectors outside the certified subset, operation
 * rules) are dropped, reported as not convertible (ESLint rules have no fallback route).
 */
export const eslintConversion = (cwd: string, migration: MigrationResult): ConvertResult => {
  const source = migration.sources.map((item) => shown(cwd, item.file)).join(", ")
  const settings = migration.config["rules"]
  const presets = migration.config["extends"]
  const names = [
    ...(Array.isArray(presets) ? presets.map(String) : []),
    ...(isPlainObject(settings) ? Object.keys(settings) : []),
  ]
  const catalog = names.map((rule): RuleConversion => ({
    rule,
    source,
    route: "catalog",
    fidelity: "exact with options",
    output: "aspec-lint.yaml",
  }))
  const dropped = migration.notes
    .map((note) => NOT_MIGRATED.exec(note))
    .filter((found): found is RegExpExecArray => found !== null)
    .map((found): RuleConversion => ({
      rule: String(found[1]),
      source,
      route: "fallback",
      fidelity: "not convertible",
      reason: `${String(found[2])}; dropped (ESLint rules have no fallback route)`,
      output: "–",
    }))
  const rules = [...catalog, ...dropped]
  return {
    file: migration.file,
    text: migration.text,
    sources: migration.sources,
    rules,
    definitions: {},
    targets: [],
    notes: migration.notes,
  }
}
