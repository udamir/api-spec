// The built-in rulesets: the native presets (`aspec:*`, compiled from `src/native` on first use), the default ruleset,
// and compiled rulesets seen as `LoadedRuleset`s. No Node API: the embedding entry uses it.

import { AspecLintError, type Ruleset } from "../core/index.ts"
import type { LoadedRuleset } from "../config/index.ts"
import type { RuleInfo } from "./types.ts"

/** The namespaces of built-in names: the native presets, and the presets external tools run. */
const NAMESPACES: readonly string[] = ["aspec:", "spectral:", "redocly:", "graphql-eslint:"]

/** True for a built-in ruleset name: a native preset (`aspec:recommended`) or a tool's preset (its namespace). */
export const isBuiltinName = (name: string): boolean => NAMESPACES.some((namespace) => name.startsWith(namespace))

/**
 * A native preset by name (`aspec:spec`, `aspec:recommended`, `aspec:all`, `aspec:security`, every format's rules); any
 * other name rejects with `ruleset-not-found`.
 */
export const builtinRuleset = async (name: string): Promise<Ruleset> => {
  if (name.startsWith("aspec:")) return (await import("../native/index.ts")).loadNativePreset(name)
  throw new AspecLintError("ruleset-not-found", `Unknown built-in ruleset ${name}`)
}

/** The ruleset without configuration: the native preset `aspec:recommended`. */
export const DEFAULT_RULESET = "aspec:recommended"

/**
 * The built-in ruleset for a document without configuration: `aspec:recommended` for every document (OpenAPI,
 * AsyncAPI, Arazzo, GraphQL schemas, protobuf modules, anything unrecognized).
 */
export const defaultRuleset = (): Promise<Ruleset> => builtinRuleset(DEFAULT_RULESET)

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
