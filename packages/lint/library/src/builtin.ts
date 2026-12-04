// The built-in rulesets of `@fast-lint/rulesets`, imported on first use (design 02 §2.11), the default ruleset of a
// document's format, and compiled rulesets seen as `LoadedRuleset`s. No Node API: the embedding entry uses it.

import { FastLintError, type FormatFamily, type Ruleset } from "@fast-lint/core"
import type { ProtoDocument } from "@fast-lint/adapters"
import type { LoadedRuleset } from "@fast-lint/loader"
import { detectFormats, familyOf } from "@fast-lint/model"
import type * as Rulesets from "@fast-lint/rulesets"
import type { CompatMode } from "@fast-lint/rulesets"
import type { RuleInfo } from "./types.ts"

let rulesets: Promise<typeof Rulesets> | undefined

/** `@fast-lint/rulesets`, imported once. */
export const rulesetsModule = (): Promise<typeof Rulesets> => {
  rulesets ??= import("@fast-lint/rulesets")
  return rulesets
}

/** True for a name of the built-in namespaces (`spectral:oas`, `fast-lint:protoapi`, …). */
export const isBuiltinName = (name: string): boolean => /^(?:spectral|fast-lint):/.test(name)

/**
 * The built-in rulesets under a compat mode (D-66): `auto` and `spectral` the Spectral presets as they are, the others
 * compiled from the catalog (loaded then) with the mode's profiles and result codes.
 */
export const builtinsFor = async (
  compat: CompatMode = "auto",
): Promise<Readonly<Record<string, Rulesets.BuiltinRuleset>>> => (await rulesetsModule()).builtinRulesetsFor(compat)

/** A built-in ruleset by name under a compat mode; an unknown name rejects with `ruleset-not-found`. */
export const builtinRuleset = async (name: string, compat?: CompatMode): Promise<Ruleset> => {
  const builtinRulesets = await builtinsFor(compat)
  const found = Object.hasOwn(builtinRulesets, name) ? builtinRulesets[name] : undefined
  if (found === undefined) throw new FastLintError("ruleset-not-found", `Unknown built-in ruleset ${name}`)
  return found
}

const FAMILY_DEFAULT: Readonly<Record<FormatFamily, string>> = {
  openapi: "spectral:oas",
  asyncapi: "spectral:asyncapi",
  protoapi: "fast-lint:protoapi",
  "json-schema": "spectral:oas",
  arazzo: "spectral:arazzo",
  unknown: "spectral:oas",
}

/** The built-in ruleset for a document's format: OpenAPI (and anything unknown) `spectral:oas`, Arazzo `spectral:arazzo`, and so on. */
export const defaultRuleset = (data: unknown, compat?: CompatMode): Promise<Ruleset> =>
  builtinRuleset(FAMILY_DEFAULT[familyOf(detectFormats(data))], compat)

/** The import paths of a module's own files (buf's targets, the buf functions' `files` option). */
export const ownImportPaths = (document: ProtoDocument): string[] =>
  [...document.files].filter(([, file]) => document.isOwnSource(file)).map(([importPath]) => importPath)

/** `fast-lint:protoapi` configured by the module's own `buf.yaml` (buf's defaults without one). */
export const protoapiFor = async (document: ProtoDocument): Promise<Ruleset> =>
  (await rulesetsModule()).protoapiRulesetFor(document.lint, { files: ownImportPaths(document) })

/** True for a `LoadedRuleset` (a compiled `Ruleset` has no `forSource`). */
export const isLoaded = (ruleset: Ruleset | LoadedRuleset): ruleset is LoadedRuleset => "forSource" in ruleset

/** A compiled ruleset as a `LoadedRuleset` without overrides. */
export const asLoaded = (ruleset: Ruleset): LoadedRuleset => ({
  source: null,
  files: [],
  hasOverrides: false,
  ruleset,
  forSource: () => ruleset,
})

/** The rules of a ruleset as the reporters and an overview need them, by result code (a catalog rule's display id). */
export const ruleInfos = (ruleset: Ruleset): RuleInfo[] =>
  Object.values(ruleset.rules).map((rule) => ({
    name: rule.code ?? rule.name,
    description: rule.description ?? undefined,
    documentationUrl: rule.documentationUrl ?? undefined,
    severity: rule.severity,
    enabled: rule.enabled !== false && rule.severity !== -1,
  }))
