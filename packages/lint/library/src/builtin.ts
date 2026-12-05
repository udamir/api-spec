// The built-in rulesets of `@aspec/lint-rulesets`, imported on first use (design 02 §2.11), the default ruleset of a
// document's format, and compiled rulesets seen as `LoadedRuleset`s. No Node API: the embedding entry uses it.

import { AspecLintError, getProp, presetName, type Ruleset } from "@aspec/lint-core"
import type { ProtoDocument } from "@aspec/lint-adapters"
import type { LoadedRuleset } from "@aspec/lint-loader"
import { detectFormats, familyOf } from "@aspec/lint-model"
import type * as Rulesets from "@aspec/lint-rulesets"
import type { CompatMode } from "@aspec/lint-rulesets"
import type { RuleInfo } from "./types.ts"

let rulesets: Promise<typeof Rulesets> | undefined

/** `@aspec/lint-rulesets`, imported once. */
export const rulesetsModule = (): Promise<typeof Rulesets> => {
  rulesets ??= import("@aspec/lint-rulesets")
  return rulesets
}

/** True for a name of the built-in namespaces (`spectral:oas`, `aspec:protoapi`, `graphql-eslint:schema-all`, …). */
export const isBuiltinName = (name: string): boolean => /^(?:spectral|aspec|fast-lint|graphql-eslint):/.test(name)

/**
 * The built-in rulesets under a compat mode (D-66): `auto` and `spectral` the Spectral presets as they are, the others
 * compiled from the catalog (loaded then) with the mode's profiles and result codes.
 */
export const builtinsFor = async (
  compat: CompatMode = "auto",
): Promise<Readonly<Record<string, Rulesets.BuiltinRuleset>>> => (await rulesetsModule()).builtinRulesetsFor(compat)

/**
 * A built-in ruleset by name under a compat mode (`aspec:recommended`, `aspec:all` and graphql-eslint's presets compiled
 * from the catalog on first use; for a document of `family` `graphapi`, the `aspec:*` presets with the GraphQL rules);
 * an unknown name rejects with `ruleset-not-found`.
 */
export const builtinRuleset = async (written: string, compat?: CompatMode, family?: string): Promise<Ruleset> => {
  const name = presetName(written)
  const module = await rulesetsModule()
  if (module.isNativePresetName(name)) return module.loadNativePreset(name, compat, family)
  const builtinRulesets = await builtinsFor(compat)
  const found = Object.hasOwn(builtinRulesets, name) ? builtinRulesets[name] : undefined
  if (found === undefined) throw new AspecLintError("ruleset-not-found", `Unknown built-in ruleset ${name}`)
  return found
}

/** The ruleset without configuration (D-42 as amended by the owner, 2026-12-04; roadmap C10). */
export const DEFAULT_RULESET = "aspec:recommended"

/**
 * The built-in ruleset for a document without configuration: `aspec:recommended` for every JSON and YAML document
 * (OpenAPI, AsyncAPI, Arazzo 1.0 and 1.1, anything unrecognized), `aspec:protoapi` with buf's defaults for a
 * protobuf module given as a parsed document (D-38).
 */
export const defaultRuleset = (data: unknown, compat?: CompatMode): Promise<Ruleset> => {
  const family = familyOf(detectFormats(data))
  return builtinRuleset(family === "protoapi" ? "aspec:protoapi" : DEFAULT_RULESET, compat, family)
}

/** The import paths of a module's own files (buf's targets, the buf functions' `files` option). */
export const ownImportPaths = (document: ProtoDocument): string[] =>
  [...document.files].filter(([, file]) => document.isOwnSource(file)).map(([importPath]) => importPath)

/** `aspec:protoapi` configured by the module's own `buf.yaml` (buf's defaults without one). */
export const protoapiFor = async (document: ProtoDocument): Promise<Ruleset> =>
  (await rulesetsModule()).protoapiRulesetFor(document.lint, { files: ownImportPaths(document) })

/** True for a `LoadedRuleset` (a compiled `Ruleset` has no `forSource`). */
export const isLoaded = (ruleset: Ruleset | LoadedRuleset): ruleset is LoadedRuleset => "forSource" in ruleset

/** The notes of a built-in preset compiled under a compat mode (the rules the mode could not change). */
const notesOf = (ruleset: Ruleset): string[] => {
  const notes = getProp(ruleset, "notes")
  return Array.isArray(notes) ? notes.filter((note): note is string => typeof note === "string") : []
}

/** A compiled ruleset as a `LoadedRuleset` without overrides (with a built-in preset's compat notes). */
export const asLoaded = (ruleset: Ruleset): LoadedRuleset => {
  const notes = notesOf(ruleset)
  return {
    source: null,
    files: [],
    hasOverrides: false,
    ruleset,
    forSource: () => ruleset,
    ...(notes.length === 0 ? {} : { notes }),
  }
}

const codesOf = (ruleset: Ruleset): string[] => ruleInfos(ruleset).map((info) => info.name)

/**
 * The compat notes of the default ruleset when a run used it (D-42): under any mode but `auto`, the rules of
 * `aspec:recommended` the mode could not change, when one of its rules is among `rules`.
 */
export const defaultRulesetNotes = async (compat: CompatMode, rules: readonly RuleInfo[]): Promise<string[]> => {
  if (compat === "auto") return []
  const preset = await builtinRuleset(DEFAULT_RULESET, compat)
  const used = new Set(rules.map((rule) => rule.name))
  return codesOf(preset).some((code) => used.has(code)) ? notesOf(preset) : []
}

/** The rules of a ruleset as the reporters and an overview need them, by result code (a catalog rule's display id). */
export const ruleInfos = (ruleset: Ruleset): RuleInfo[] =>
  Object.values(ruleset.rules).map((rule) => ({
    name: rule.code ?? rule.name,
    description: rule.description ?? undefined,
    documentationUrl: rule.documentationUrl ?? undefined,
    severity: rule.severity,
    enabled: rule.enabled !== false && rule.severity !== -1,
  }))
