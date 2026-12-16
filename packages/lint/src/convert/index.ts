// `src/convert`: the converter of other tools' lint configurations to a native `aspec-lint.yaml` (`convert`), with a
// report entry per rule, and its verification on documents (`verify`). The tables in `mapping/` hold everything the
// converter knows of the tools' configuration formats; the native side comes from the catalog (`src/native`) and the
// declarative rule vocabulary.

import { resolve } from "node:path"
import { codePointCompare } from "../core/index.ts"
import { defaultIO } from "../config/index.ts"
import { buildConfig } from "./emit/config.ts"
import { configText } from "./emit/text.ts"
import { convertFile, discoverFiles, relativePath } from "./input/index.ts"
import { catalogProblems, MAPPING, tableProblems } from "./mapping/index.ts"
import { MODULE_OPTIONS } from "./mapping/tools.ts"
import { catalogFacts, type CatalogFacts, type ConvertContext } from "./settings/context.ts"
import type { Draft } from "./settings/draft.ts"
import type { ConversionEntry, ConversionTotals, ConvertOptions, ConvertResult, Outcome } from "./types.ts"

export { toolOfDialect } from "./mapping/tools.ts"
export { verify } from "./verify/index.ts"
export type * from "./types.ts"

/** The number of entries per outcome. */
export const totalsOf = (entries: readonly ConversionEntry[]): ConversionTotals => {
  const count = (outcome: Outcome): number => entries.filter((entry) => entry.outcome === outcome).length
  return {
    rules: entries.length,
    catalog: count("catalog"),
    declarative: count("declarative"),
    approximate: count("approximate"),
    imported: count("imported"),
    unconvertible: count("unconvertible"),
  }
}

/** An entry with its targets renamed, and unconvertible when none of its native targets is in the catalog. */
export const finalEntry = (
  entry: ConversionEntry,
  renamed: ReadonlyMap<string, string>,
  missing: ReadonlySet<string>,
) => {
  const target = entry.target?.map((name) => renamed.get(name) ?? name)
  if (target === undefined) return entry
  const absent = target.filter((name) => missing.has(name))
  if (absent.length === 0) return { ...entry, target }
  const note = [entry.note, `not in the native catalog: ${absent.join(", ")}`].filter(Boolean).join("; ")
  if (absent.length < target.length) return { ...entry, target, note }
  return { ...entry, target, outcome: "unconvertible" as const, reason: "no-native-equivalent" as const, note }
}

/** The context of a conversion: the mapping tables, the loaded native catalog, file access. */
export const convertContext = async (options: ConvertOptions = {}): Promise<ConvertContext> => {
  const { loadNativeCatalog } = await import("../native/index.ts")
  return {
    cwd: options.cwd ?? process.cwd(),
    mapping: MAPPING,
    catalog: await catalogFacts(await loadNativeCatalog()),
    io: { ...defaultIO, ...options.io },
  }
}

/**
 * Converts configuration files (`options.files`, else the ones found in `options.cwd`) to one `aspec-lint.yaml` over
 * the native catalog, with a report entry per rule.
 */
export const convert = async (options: ConvertOptions = {}): Promise<ConvertResult> => {
  const context = await convertContext(options)
  const given = options.files !== undefined && options.files.length > 0
  const files = given ? options.files : await discoverFiles(context, options.from)
  const drafts: Draft[] = []
  for (const file of files) drafts.push(await convertFile(context, file, options.keep ?? "drop", options.from))
  const ignoreFiles = (options.ignoreFiles ?? []).map((file) => relativePath(context.cwd, resolve(context.cwd, file)))
  const { config, renamed, missing } = buildConfig(context, drafts, ignoreFiles)
  const absent = new Set(missing)
  const entries = drafts.flatMap((draft) => draft.entries.map((entry) => finalEntry(entry, renamed, absent)))
  const inputs = drafts.map((draft) => ({ file: draft.file, tool: draft.tool }))
  return {
    cwd: context.cwd,
    inputs,
    config,
    text: configText(
      config,
      inputs.map((input) => input.file),
    ),
    entries,
    totals: totalsOf(entries),
  }
}

/**
 * The problems of the mapping tables: their shape, and every native id or option they name that the native catalog
 * does not have, as sorted lines.
 */
export const checkMapping = async (options: ConvertOptions = {}): Promise<string[]> => {
  const context = await convertContext(options)
  const problems = catalogProblems(MAPPING, context.catalog, moduleOptionProblems(context.catalog))
  return [...tableProblems(MAPPING.tables), ...problems].sort(codePointCompare)
}

/** The module options whose native rule or option the catalog lacks. */
export const moduleOptionProblems = (
  catalog: Pick<CatalogFacts, "optionsOf">,
  options: Readonly<Record<string, readonly [string, string]>> = MODULE_OPTIONS,
): string[] =>
  Object.entries(options).flatMap(([option, [id, native]]) => {
    const declared = catalog.optionsOf(id)
    if (declared === undefined) return [`module option ${option} → ${id}: no such native rule`]
    return declared.includes(native) ? [] : [`module option ${option} → ${id}: no native option "${native}"`]
  })
