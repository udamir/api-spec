// `aspec lint convert` (design chapter 16 §16.7): a vendor configuration (Spectral, Redocly, vacuum; an ESLint
// configuration with graphql-eslint; aspec lint's own `aspec-lint.yaml` and `buf.yaml`) as an `aspec-lint.yaml` whose
// custom rules are native tree rules where the conversion is exact (or approximate, on request), and which imports the
// vendor files for everything else: the catalog rules they set (run by their catalog implementations, the vendor's
// profile kept) and the rules that stay on the fallback route. A converted rule keeps its name, so it replaces the
// imported one and its results keep their code.

import { basename, join, relative, resolve } from "node:path"
import { isPlainObject, type Rule, type SpectralRule } from "@aspec/lint-core"
import { redoclySource } from "@aspec/lint-functions/assert"
import { coreFunctions } from "@aspec/lint-functions"
import {
  isNativeConfigFile,
  migrateWithRules,
  type MigrateOptions,
  type MigrationResult,
  type ReportRule,
  type RuleMigration,
} from "@aspec/lint-loader"
import { certifyRules } from "./certify.ts"
import { emitConfig } from "./emit.ts"
import { convertSpectralRule, type SpectralConversion } from "./spectral.ts"
import type { ConvertOptions, ConvertResult, RuleConversion } from "./types.ts"

const CORE: ReadonlySet<string> = new Set(Object.keys(coreFunctions))

const isActive = (rule: Rule): boolean => rule.enabled !== false && rule.severity !== -1

const shown = (cwd: string, file: string): string => relative(cwd, file) || basename(file)

type Converted = { conversion: RuleConversion; definition?: Readonly<Record<string, unknown>> }

/**
 * A Redocly configurable rule (`rule/…`) as a `dialect: redocly` rule of `aspec-lint.yaml`: the same definition compiled
 * by the same Redocly dialect, for the same spec versions, so its results are Redocly's by construction. Rules that
 * call plugin assertion functions, or that versions configure differently, stay with the import.
 */
const redoclyConversion = (rule: Rule | undefined, source: string): Converted => {
  const kept = `import: ${source}`
  const name = rule?.name ?? ""
  const redocly = rule?.type === "native" ? redoclySource(rule) : undefined
  const refuse = (reason: string): Converted => ({
    conversion: { rule: name, source, route: "fallback", fidelity: "not convertible", reason, output: kept },
  })
  if (redocly === undefined) return refuse("a native rule of a vendor configuration stays with its import")
  if (redocly.custom) return refuse("it calls plugin assertion functions, which stay with their plugins")
  if (name !== redocly.id) return refuse("spec versions configure it differently")
  const definition = isPlainObject(redocly.definition) ? redocly.definition : {}
  return {
    conversion: {
      rule: name,
      source,
      route: "tree",
      fidelity: "exact",
      reason: "Redocly dialect",
      output: "aspec-lint.yaml",
    },
    definition: { dialect: "redocly", versions: redocly.versions, ...definition },
  }
}

/** A vacuum ruleset's custom rule has vacuum's semantics (its field resolution, its messages): approximate at best. */
const withDialect = (converted: SpectralConversion, vacuum: boolean): SpectralConversion =>
  vacuum && converted.fidelity === "exact"
    ? {
        ...converted,
        fidelity: "approximate",
        reason: "a vacuum custom rule: vacuum resolves fields and words messages its own way",
      }
    : converted

/** What converting one custom rule needs to know besides the rule. */
interface CustomContext extends ConvertOptions {
  readonly source: string
  readonly certify: ReturnType<typeof certifyRules>
  /** A vendor file sets the rule per document or API. */
  readonly scoped: boolean
  readonly vacuum: boolean
}

const keptWith = (
  rule: string,
  context: CustomContext,
  fidelity: RuleConversion["fidelity"],
  reason: string,
): Converted => ({
  conversion: {
    rule,
    source: context.source,
    route: "fallback",
    fidelity,
    reason,
    output: `import: ${context.source}`,
  },
})

/** A converted Spectral rule's place: written (exact, or approximate on request), unless a verification kept it. */
const spectralConversion = (rule: SpectralRule, context: CustomContext): Converted => {
  const converted = withDialect(convertSpectralRule(rule, context.certify(rule), CORE), context.vacuum)
  const keep = context.keep?.get(rule.name)
  if (keep !== undefined) return keptWith(rule.name, context, "not convertible", keep)
  const accepted =
    converted.fidelity === "exact" || (converted.fidelity === "approximate" && context.acceptApproximate === true)
  if (converted.definition === undefined || !accepted)
    return keptWith(rule.name, context, converted.fidelity, converted.reason ?? "")
  const { fidelity, reason } = converted
  const conversion: RuleConversion = {
    rule: rule.name,
    source: context.source,
    route: "tree",
    fidelity,
    ...(reason === undefined ? {} : { reason }),
    output: "aspec-lint.yaml",
  }
  return { conversion, definition: converted.definition }
}

/** A custom rule of a vendor file, converted (or kept with the import). */
const customConversion = (rule: Rule | undefined, context: CustomContext): Converted => {
  if (context.scoped)
    return keptWith(
      rule?.name ?? "",
      context,
      "not convertible",
      "set per document or API (overrides, apis), which stay with the import",
    )
  return rule?.type === "spectral" ? spectralConversion(rule, context) : redoclyConversion(rule, context.source)
}

/** How a catalog rule set natively (`native`) was migrated: by its canonical id, with the vendor's behaviour as options. */
const nativeConversion = (rule: RuleConversion, migrated: RuleMigration | undefined): RuleConversion => {
  if (migrated === undefined || !migrated.native) return rule
  const differences = migrated.differences
  return {
    ...rule,
    rule: migrated.rule,
    output: "aspec-lint.yaml",
    fidelity: differences.length === 0 ? "exact with options" : "approximate",
    ...(differences.length === 0 ? {} : { reason: differences.join("; ") }),
  }
}

/**
 * The catalog rules the vendor files set: run by their catalog implementations (the vendor's profile) through the
 * import, or set by canonical id (`native`).
 */
const catalogConversions = (
  catalog: readonly ReportRule[],
  migrated: readonly RuleMigration[],
  cwd: string,
): RuleConversion[] => {
  const seen = new Set<string>()
  return catalog.flatMap((rule): RuleConversion[] => {
    const { winner } = rule
    const source = shown(cwd, winner.layer)
    const key = `${winner.id} ${source}`
    if (!winner.enabled || seen.has(key)) return []
    seen.add(key)
    const conversion: RuleConversion = {
      rule: winner.id,
      source,
      route: "catalog",
      fidelity: "exact",
      output: `import: ${source}`,
    }
    return [
      nativeConversion(
        conversion,
        migrated.find((item) => item.rule === rule.rule),
      ),
    ]
  })
}

const HEADER = (sources: string): string[] => [
  `aspec lint configuration converted from ${sources} by \`aspec lint convert\`.`,
  "Converted rules are native tree rules; the import keeps the catalog rules and the rules that stay on the",
  "fallback route, with the vendor's semantics. Each converted rule keeps its name, so it replaces the imported one.",
]

/** The configuration: the migration's (imports, settings, ignore files) with the converted rules. */
const configOf = (
  migration: MigrationResult,
  definitions: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const { import: imports, rules, ...rest } = migration.config
  const settings = typeof rules === "object" && rules !== null ? rules : {}
  const merged = { ...settings, ...definitions }
  return { import: imports, ...(Object.keys(merged).length === 0 ? {} : { rules: merged }), ...rest }
}

const NOT_MIGRATED = /^(\S+) is not migrated: (.*)$/

/**
 * An ESLint configuration's graphql-eslint settings (stage TG's migration): the rules and presets as catalog ids with
 * graphql-eslint's options; settings aspec lint cannot run (esquery selectors outside the certified subset, operation
 * rules) are dropped, reported as not convertible (ESLint rules have no fallback route).
 */
const eslintConversion = (cwd: string, migration: MigrationResult): ConvertResult => {
  const source = migration.sources.map((item) => shown(cwd, item.file)).join(", ")
  const settings = migration.config["rules"]
  const presets = migration.config["extends"]
  const catalog = [...(Array.isArray(presets) ? presets.map(String) : []), ...Object.keys(settings ?? {})]
  const rules: RuleConversion[] = [
    ...catalog.map((rule): RuleConversion => ({
      rule,
      source,
      route: "catalog",
      fidelity: "exact with options",
      output: "aspec-lint.yaml",
    })),
    ...migration.notes.flatMap((note): RuleConversion[] => {
      const found = NOT_MIGRATED.exec(note)
      return found === null
        ? []
        : [
            {
              rule: found[1] ?? "",
              source,
              route: "fallback",
              fidelity: "not convertible",
              reason: `${found[2] ?? ""}; dropped (ESLint rules have no fallback route)`,
              output: "–",
            },
          ]
    }),
  ]
  return {
    file: migration.file,
    text: migration.text,
    sources: migration.sources,
    rules,
    definitions: {},
    notes: migration.notes,
  }
}

/** `migrate`'s options for a conversion (a native dialect is never migrated: `convertNative` takes those). */
const migrateOptions = (options: ConvertOptions, cwd: string, file: string | undefined): MigrateOptions => {
  const from = options.from === "native" || options.from === "buf" ? "auto" : (options.from ?? "auto")
  const files = file === undefined ? options.files : [file]
  return { cwd, from, native: options.native === true, ...(files === undefined ? {} : { files }) }
}

interface Migrated {
  readonly options: ConvertOptions
  readonly cwd: string
  readonly result: MigrationResult
  readonly rules: ReadonlyMap<string, Readonly<Record<string, Rule>>>
  readonly scoped: (file: string, rule: string) => boolean
}

/** The custom rules of each vendor file, converted; the definitions written, by name. */
const customConversions = ({ options, cwd, result, rules, scoped }: Migrated) => {
  const conversions: RuleConversion[] = []
  const definitions: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const [layer, layerRules] of rules) {
    const spectral = Object.values(layerRules).filter(
      (rule): rule is SpectralRule => rule.type === "spectral" && isActive(rule),
    )
    const base = {
      ...options,
      source: shown(cwd, layer),
      certify: certifyRules(spectral),
      vacuum: result.sources.find((source) => source.file === layer)?.dialect === "vacuum",
    }
    for (const { name } of result.custom.filter((item) => item.file === layer)) {
      const { conversion, definition } = customConversion(layerRules[name], { ...base, scoped: scoped(layer, name) })
      conversions.push(conversion)
      if (definition !== undefined) definitions[name] = definition
    }
  }
  return { conversions, definitions }
}

/** Converts a vendor configuration (without verification: `convertAndVerify`). */
export const convert = async (options: ConvertOptions = {}): Promise<ConvertResult> => {
  const cwd = resolve(options.cwd ?? process.cwd())
  const file = options.file === undefined ? undefined : resolve(cwd, options.file)
  if (file !== undefined && (isNativeConfigFile(file) || basename(file) === "buf.yaml"))
    return (await import("./native.ts")).convertNative(file, cwd)
  const { result, rules, catalog, scoped } = await migrateWithRules(migrateOptions(options, cwd, file))
  if (result.sources.some((source) => source.dialect === "eslint")) return eslintConversion(cwd, result)
  const { conversions, definitions } = customConversions({ options, cwd, result, rules, scoped })
  conversions.push(...catalogConversions(catalog, result.rules, cwd))
  const config = configOf(result, definitions)
  const sources = result.sources.map((source) => shown(cwd, source.file)).join(", ")
  return {
    file: join(cwd, "aspec-lint.yaml"),
    text: emitConfig(config, HEADER(sources)),
    sources: result.sources,
    rules: conversions,
    definitions,
    notes: result.notes,
  }
}
