// Merged layers → one IR ruleset (design 14 §14.5): the winning cell settings compiled by `compileCatalog`, each cell
// implemented by the IR rule of the layer that won it where that layer has one (its own Spectral or declarative rule),
// else by the built-in Spectral rules and the native implementations; then every layer's custom rules under their
// own names (lower layers first, so a higher layer's rule of the same name wins) and the layers' location overrides.

import { basename } from "node:path"
import { setOwn, type Format, type ParserOptions, type Rule, type Ruleset } from "@api-spec/lint-core"
import {
  applyCompat,
  compileCatalog,
  spectralImplementation,
  type Catalog,
  type CompatMode,
  type ImplementationProvider,
  type MissingImplementation,
} from "@api-spec/lint-rulesets"
import { isConflict, mergeViews, type NamedView } from "./merge.ts"
import type { MergedCell } from "./types.ts"

export interface MergedCompileOptions {
  readonly catalog: Catalog
  /** Highest precedence first when `ordered`. */
  readonly views: readonly NamedView[]
  readonly ordered: boolean
  /** The built-in Spectral rulesets (implementations of Spectral-profile cells no layer implements itself). */
  readonly builtins: Readonly<Record<string, Ruleset>>
  /** Further implementations (the native rule ports). */
  readonly implementations: readonly ImplementationProvider[]
  /** `--compat`: each winning cell's profile and display id under the mode (D-54, D-66). */
  readonly compat?: CompatMode | undefined
}

export interface MergedCompilation {
  readonly ruleset: Ruleset
  readonly merged: readonly MergedCell[]
  /** Enabled cells no implementation covers. */
  readonly missing: readonly MissingImplementation[]
  /** One-line notes: conflicts, missing implementations, the compiler's notes. */
  readonly notes: readonly string[]
}

const DEFAULT_PARSER_OPTIONS: ParserOptions = { duplicateKeys: 0, incompatibleValues: 0 }

/**
 * A catalog rule the layer compiled (an extended preset's) under other options than the cell's setting gives (a setting
 * with options of a rule the preset has): the providers compile the setting instead.
 */
const otherOptions = (rule: Rule, options: Readonly<Record<string, unknown>>): boolean =>
  rule.type === "native" &&
  rule.canonical !== undefined &&
  Object.keys(options).length > 0 &&
  JSON.stringify(rule.options) !== JSON.stringify(options)

/** Implements a cell by the IR rule of the layer that won it, when that layer has a rule of the display id. */
const layerImplementation =
  (views: readonly NamedView[]): ImplementationProvider =>
  (request) => {
    const view = views.find(({ layer }) => layer === request.setting.origin.layer)?.view
    const id = request.setting.displayId
    const rule = view !== undefined && Object.hasOwn(view.rules, id) ? view.rules[id] : undefined
    if (rule === undefined || otherOptions(rule, request.setting.options)) return []
    return [{ rule, versions: request.versions }]
  }

/** The ids the layers wrote for each rule run once natively (the result shows the canonical id with them as aliases). */
const conflictAliases = (merged: readonly MergedCell[]): Map<string, Set<string>> => {
  const aliases = new Map<string, Set<string>>()
  for (const item of merged.filter((cell) => cell.decision === "native")) {
    const ids = aliases.get(item.cell.rule) ?? new Set<string>()
    for (const { setting } of item.settings) if (setting.displayId !== item.cell.rule) ids.add(setting.displayId)
    aliases.set(item.cell.rule, ids)
  }
  return aliases
}

const withAliases = (rule: Rule, aliases: Map<string, Set<string>>): Rule => {
  const ids = rule.canonical === undefined || rule.code !== rule.canonical ? undefined : aliases.get(rule.canonical)
  return ids === undefined || ids.size === 0 ? rule : { ...rule, aliases: [...(rule.aliases ?? []), ...ids] }
}

/** The one-line note of a run whose layers set cells differently (design 14 §14.5 step 7). */
export const conflictNote = (merged: readonly MergedCell[]): string | undefined => {
  const rules = [...new Set(merged.filter(isConflict).map((item) => item.cell.rule))]
  if (rules.length === 0) return undefined
  const files = [
    ...new Set(merged.filter(isConflict).flatMap((item) => item.settings.map(({ layer }) => basename(layer)))),
  ]
  const shown = rules.slice(0, 5).join(", ")
  const more = rules.length > 5 ? ` and ${String(rules.length - 5)} more` : ""
  return `${String(rules.length)} rules are set differently by ${files.join(", ")} (${shown}${more}): see \`aspec lint config print\``
}

const missingNote = (missing: readonly MissingImplementation[]): string | undefined => {
  const ids = [...new Set(missing.map((item) => item.displayId))]
  if (ids.length === 0) return undefined
  const shown = ids.slice(0, 5).join(", ")
  const more = ids.length > 5 ? ` and ${String(ids.length - 5)} more` : ""
  return `${String(ids.length)} configured rules have no implementation yet and do not run (${shown}${more})`
}

/** The diagnostics of the highest view that says whose they are. */
const diagnosticsOf = (views: readonly NamedView[]): Pick<Ruleset, "diagnostics"> => {
  const value = views.find(({ view }) => view.diagnostics !== undefined)?.view.diagnostics
  return value === undefined ? {} : { diagnostics: value }
}

/** Merges the views and compiles the result. */
export const compileMerged = (options: MergedCompileOptions): MergedCompilation => {
  const { catalog, views, ordered } = options
  const merged = mergeViews({ catalog, views, ordered })
  const winners = merged.map(({ cell, winner }) => ({ cell, setting: winner }))
  const compat = applyCompat(catalog, winners, options.compat ?? "auto")
  const compiled = compileCatalog({
    catalog,
    settings: compat.settings,
    implementations: [layerImplementation(views), spectralImplementation(options.builtins), ...options.implementations],
  })
  const aliases = conflictAliases(merged)
  const rules: Record<string, Rule> = {}
  for (const rule of Object.values(compiled.ruleset.rules)) setOwn(rules, rule.name, withAliases(rule, aliases))
  const formats = new Set<Format>(compiled.ruleset.formats)
  for (const { view } of views.toReversed()) {
    const custom = new Set(view.custom)
    for (const [name, rule] of Object.entries(view.rules)) if (custom.has(name)) setOwn(rules, name, rule)
    view.formats.forEach((format) => formats.add(format))
  }
  const missing = compiled.missing.filter((item) => merged.some((cell) => isEnabledFor(cell, item)))
  const ruleset: Ruleset = {
    rules,
    formats: [...formats],
    parserOptions:
      views.find(({ view }) => view.parserOptions !== undefined)?.view.parserOptions ?? DEFAULT_PARSER_OPTIONS,
    locationOverrides: views.toReversed().flatMap(({ view }) => view.locationOverrides),
    ...diagnosticsOf(views),
  }
  const notes = [conflictNote(merged), missingNote(missing), ...compat.notes, ...compiled.notes].filter(
    (note) => note !== undefined,
  )
  return { ruleset, merged, missing, notes }
}

/** True when a missing group's cells run (a rule switched off needs no implementation). */
const isEnabledFor = (cell: MergedCell, item: MissingImplementation): boolean =>
  cell.cell.rule === item.rule &&
  cell.winner.displayId === item.displayId &&
  item.versions.includes(cell.cell.version) &&
  cell.winner.enabled &&
  cell.winner.severity !== -1
