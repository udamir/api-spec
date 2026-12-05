// `aspec lint convert` (design chapter 16 §16.7): a vendor configuration (Spectral, Redocly, vacuum; an ESLint
// configuration with graphql-eslint; aspec lint's own `aspec-lint.yaml` and `buf.yaml`) as an `aspec-lint.yaml` whose
// custom rules are native tree rules where the conversion is exact (or approximate, on request), and which imports the
// vendor files for everything else: the catalog rules they set (run by their catalog implementations, the vendor's
// profile kept) and the rules that stay on the fallback route. A converted rule keeps its name, so it replaces the
// imported one and its results keep their code.

import { basename, join, resolve } from "node:path"
import { isPlainObject, type Rule, type SpectralRule } from "@aspec/lint-core"
import { coreFunctions } from "@aspec/lint-functions"
import { isNativeConfigFile, migrateWithRules, type MigrateOptions, type MigrationResult } from "@aspec/lint-loader"
import { certifyRules } from "./certify.ts"
import { emitConfig } from "./emit.ts"
import type { MutationTarget } from "./mutate.ts"
import { convertSpectralRule, type SpectralConversion } from "./spectral.ts"
import type { ConvertOptions, ConvertResult, RuleConversion } from "./types.ts"
import { catalogConversions, eslintConversion, kept, redoclyConversion, shown, type Converted } from "./vendors.ts"

const CORE: ReadonlySet<string> = new Set(Object.keys(coreFunctions))

const isActive = (rule: Rule): boolean => rule.enabled !== false && rule.severity !== -1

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

/** A converted Spectral rule and where it checks, unless it stays on the fallback route. */
const spectralConversion = (rule: SpectralRule, context: CustomContext): Converted & { target?: MutationTarget } => {
  const { source } = context
  const converted = withDialect(convertSpectralRule(rule, context.certify(rule), CORE), context.vacuum)
  const keep = context.keep?.get(rule.name)
  if (keep !== undefined) return kept(rule.name, source, "not convertible", keep)
  if (converted.fidelity === "not convertible") return kept(rule.name, source, converted.fidelity, converted.reason)
  if (converted.fidelity === "approximate" && context.acceptApproximate !== true)
    return kept(rule.name, source, converted.fidelity, converted.reason)
  const reason = converted.fidelity === "approximate" ? { reason: converted.reason } : {}
  const conversion: RuleConversion = {
    rule: rule.name,
    source,
    route: "tree",
    fidelity: converted.fidelity,
    ...reason,
    output: "aspec-lint.yaml",
  }
  return { conversion, definition: converted.definition, target: converted.target }
}

/** A custom rule of a vendor file, converted (or kept with the import). */
const customConversion = (rule: Rule, context: CustomContext): Converted & { target?: MutationTarget } => {
  if (!isActive(rule)) return kept(rule.name, context.source, "not convertible", "the configuration disables it")
  if (context.scoped)
    return kept(
      rule.name,
      context.source,
      "not convertible",
      "set per document or API (overrides, apis), which stay with the import",
    )
  return rule.type === "spectral" ? spectralConversion(rule, context) : redoclyConversion(rule, context.source)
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
  const { import: imports, rules: settings, ...rest } = migration.config
  const rules = { ...(isPlainObject(settings) ? settings : {}), ...definitions }
  return { import: imports, ...(Object.keys(rules).length === 0 ? {} : { rules }), ...rest }
}

/** `migrate`'s options for a conversion. */
const migrateOptions = (options: ConvertOptions, cwd: string, file: string | undefined): MigrateOptions => {
  const files = file === undefined ? options.files : [file]
  return {
    cwd,
    from: options.from ?? "auto",
    native: options.native === true,
    ...(files === undefined ? {} : { files }),
  }
}

interface Migrated {
  readonly options: ConvertOptions
  readonly cwd: string
  readonly result: MigrationResult
  readonly rules: ReadonlyMap<string, Readonly<Record<string, Rule>>>
  readonly scoped: (file: string, rule: string) => boolean
}

/** The custom rules of each vendor file, converted; the definitions written, by name; where they check. */
const customConversions = ({ options, cwd, result, rules, scoped }: Migrated) => {
  const conversions: RuleConversion[] = []
  const definitions: Record<string, Readonly<Record<string, unknown>>> = {}
  const targets: MutationTarget[] = []
  for (const [layer, layerRules] of rules) {
    const all = Object.values(layerRules)
    const spectral = all.filter((rule): rule is SpectralRule => rule.type === "spectral" && isActive(rule))
    const base = {
      ...options,
      source: shown(cwd, layer),
      certify: certifyRules(spectral),
      vacuum: result.sources.some((source) => source.file === layer && source.dialect === "vacuum"),
    }
    const custom = new Set(result.custom.filter((item) => item.file === layer).map((item) => item.name))
    for (const rule of all.filter((item) => custom.has(item.name))) {
      const converted = customConversion(rule, { ...base, scoped: scoped(layer, rule.name) })
      conversions.push(converted.conversion)
      if (converted.definition !== undefined) definitions[rule.name] = converted.definition
      if (converted.target !== undefined) targets.push(converted.target)
    }
  }
  return { conversions, definitions, targets }
}

/** Converts a vendor configuration (without verification: `convertAndVerify`). */
export const convert = async (options: ConvertOptions = {}): Promise<ConvertResult> => {
  const cwd = resolve(options.cwd ?? process.cwd())
  const file = options.file === undefined ? undefined : resolve(cwd, options.file)
  if (file !== undefined && (isNativeConfigFile(file) || basename(file) === "buf.yaml"))
    return (await import("./native.ts")).convertNative(file, cwd)
  const { result, rules, catalog, scoped } = await migrateWithRules(migrateOptions(options, cwd, file))
  if (result.sources.some((source) => source.dialect === "eslint")) return eslintConversion(cwd, result)
  const { conversions, definitions, targets } = customConversions({
    options,
    cwd,
    result,
    rules,
    scoped,
  })
  const sources = result.sources.map((source) => shown(cwd, source.file)).join(", ")
  return {
    file: join(cwd, "aspec-lint.yaml"),
    text: emitConfig(configOf(result, definitions), HEADER(sources)),
    sources: result.sources,
    rules: [...conversions, ...catalogConversions(catalog, result.rules, cwd)],
    definitions,
    targets,
    notes: result.notes,
  }
}
