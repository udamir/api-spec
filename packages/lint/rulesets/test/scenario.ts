// Test support for the converted rule scenarios: the ruleset a fixture names (`extends` the built-in rulesets with
// mode `off`, `rules: { <rule>: true }`) as IR, and one fixture document parsed, bundled and linted by the engine.

import type { Format, LintResult, Rule, Ruleset } from "@fast-lint/core"
import { arazzo1_0 } from "@fast-lint/model"
import { bundle } from "@fast-lint/resolver"
import { lint } from "@fast-lint/engine"
import { parseDocument, parseJson, parseYaml } from "@fast-lint/adapters"
import { builtinRulesets } from "../src/index.ts"

export interface FixtureRuleset {
  readonly extends: readonly (readonly [string, string])[]
  readonly rules: Readonly<Record<string, boolean>>
}

/** The rulesets the fixtures extend that fast-lint does not ship: their formats only (every rule is off). */
const FOREIGN_FORMATS: Readonly<Record<string, readonly Format[]>> = { "spectral:arazzo": [arazzo1_0] }

const cache = new Map<string, Ruleset>()

/**
 * Spectral's `extends: [[name, "off"], …]` plus `rules: { name: true }`: every extended rule disabled except the named
 * ones; formats in Spectral's order (the extended rulesets' formats in `extends` order).
 */
export const fixtureRuleset = (definition: FixtureRuleset): Ruleset => {
  const key = JSON.stringify(definition)
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  const rules: Record<string, Rule> = {}
  const formats = new Set<Format>()
  for (const [name, mode] of definition.extends) {
    if (mode !== "off") throw new Error(`mode ${mode}`)
    const ruleset = builtinRulesets[name]
    for (const format of ruleset?.formats ?? FOREIGN_FORMATS[name] ?? []) formats.add(format)
    for (const [ruleName, rule] of Object.entries(ruleset?.rules ?? {})) rules[ruleName] = { ...rule, enabled: false }
  }
  for (const [ruleName, on] of Object.entries(definition.rules)) {
    const rule = rules[ruleName]
    if (rule === undefined) throw new Error(`unknown rule ${ruleName}`)
    rules[ruleName] = { ...rule, enabled: on }
  }
  const ruleset: Ruleset = {
    rules,
    formats: [...formats],
    parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
    locationOverrides: [],
  }
  cache.set(key, ruleset)
  return ruleset
}

/** Where the files of a fixture are mounted (Spectral's recording used the same virtual root). */
export const VIRTUAL_ROOT = "/__fixture__"

export interface LintCase {
  readonly ruleset: Ruleset
  readonly text: string
  readonly source: string | null
  readonly parser: "json" | "yaml"
  /** Files by path relative to the virtual root, and remote documents by URL. */
  readonly files?: Readonly<Record<string, string>>
  readonly remote?: Readonly<Record<string, string>>
}

const reader =
  (files: Readonly<Record<string, string>>, remote: Readonly<Record<string, string>>) =>
  (uri: string): Promise<string> => {
    const relative = uri.startsWith(`${VIRTUAL_ROOT}/`) ? uri.slice(VIRTUAL_ROOT.length + 1) : uri
    const text = files[relative] ?? remote[uri.replace(/#.*$/, "")]
    return text === undefined
      ? Promise.reject(new Error(`ENOENT: no such file or directory, open '${uri}'`))
      : Promise.resolve(text)
  }

/** Parses, bundles and lints one document as fast-lint's library will. */
export const lintCase = async (input: LintCase): Promise<LintResult[]> => {
  const entry = input.parser === "json" ? parseJson(input.text, input.source) : parseYaml(input.text, input.source)
  const remote = input.remote ?? {}
  const bundled = await bundle(entry, {
    readFile: reader(input.files ?? {}, remote),
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
    root: VIRTUAL_ROOT,
    allowRemote: Object.keys(remote).map((url) => new URL(url).host),
  })
  return lint(bundled, input.ruleset)
}

/** The comparable part of a result (Spectral's `IRuleResult`), with sources relative to the virtual root. */
export interface Comparable {
  readonly code: string
  readonly message: string
  readonly path: readonly (string | number)[]
  readonly severity: number
  readonly source?: string
  readonly range: {
    readonly start: { line: number; character: number }
    readonly end: { line: number; character: number }
  }
}

const relativeSource = (source: string): string =>
  source.startsWith(`${VIRTUAL_ROOT}/`) ? source.slice(VIRTUAL_ROOT.length + 1) : source

export const comparable = (result: LintResult): Comparable => ({
  code: result.code,
  message: result.message,
  path: [...result.path],
  severity: result.severity,
  ...(typeof result.source === "string" ? { source: relativeSource(result.source) } : {}),
  range: {
    start: { line: result.range.start.line, character: result.range.start.character },
    end: { line: result.range.end.line, character: result.range.end.character },
  },
})
