// Test support: Spectral 6.17.1 as the oracle. A Spectral `Ruleset` is converted to the compiled IR with Spectral's
// own rule functions (the function contract is the same), documents are parsed with fast-lint's adapters and bundled
// with its resolver, and both runs return results in a comparable shape.

import type { Format, LintResult, Rule, Ruleset, SpectralRule } from "@fast-lint/core"
import { detectFormats } from "@fast-lint/model"
import { bundle } from "@fast-lint/resolver"
import type * as SpectralCore from "@stoplight/spectral-core"
import type * as Parsers from "@stoplight/spectral-parsers"
import type * as RefResolver from "@stoplight/spectral-ref-resolver"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { parseDocument } from "@fast-lint/adapters"
import { lint } from "../src/index.ts"
import type { LintOptions } from "../src/index.ts"

const require = createRequire(import.meta.url)
const core = require("@stoplight/spectral-core") as typeof SpectralCore
const { Yaml } = require("@stoplight/spectral-parsers") as typeof Parsers
const { createHttpAndFileResolver } = require("@stoplight/spectral-ref-resolver") as typeof RefResolver

export const { Spectral, Document, Ruleset: SpectralRuleset } = core
export type SpectralRulesetInstance = InstanceType<typeof core.Ruleset>
export type SpectralRuleDefinition = ConstructorParameters<typeof core.Ruleset>[0]

type AnyRule = SpectralRulesetInstance["rules"][string]

const toSeverity = (value: number): Rule["severity"] => {
  if (value === -1 || value === 0 || value === 1 || value === 2 || value === 3) return value
  throw new Error(`severity ${value}`)
}

/** One Spectral rule as the IR, with its `given` expanded for the formats (Spectral's `getGivenForFormats`). */
const toRule = (rule: AnyRule, formats: Set<Format> | null): SpectralRule => ({
  type: "spectral",
  name: rule.name,
  description: rule.description,
  message: rule.message,
  severity: rule.enabled ? toSeverity(rule.severity) : -1,
  recommended: rule.recommended,
  formats: rule.formats === null ? null : ([...rule.formats] as Format[]),
  documentationUrl: rule.documentationUrl,
  given: [{ formats: null, expressions: rule.getGivenForFormats(formats) }],
  // oxlint-disable-next-line unicorn/no-thenable -- the IR names the clauses `then`, as Spectral does
  then: rule.then.map((then) => ({
    ...(then.field === undefined ? {} : { field: then.field }),
    function: then.function as never,
    functionName: then.function.name,
    ...(then.functionOptions === undefined ? {} : { functionOptions: then.functionOptions }),
  })),
  resolved: rule.resolved,
})

/** The IR of a Spectral ruleset for one document's formats. */
export const toRuleset = (ruleset: SpectralRulesetInstance, formats: Set<Format> | null): Ruleset => ({
  rules: Object.fromEntries(Object.entries(ruleset.rules).map(([name, rule]) => [name, toRule(rule, formats)])),
  formats: [...ruleset.formats] as Format[],
  parserOptions: {
    duplicateKeys: core.getDiagnosticSeverity(ruleset.parserOptions.duplicateKeys),
    incompatibleValues: core.getDiagnosticSeverity(ruleset.parserOptions.incompatibleValues),
  },
  locationOverrides: [],
})

/** The comparable part of a result (Spectral's `IRuleResult`). */
export interface Comparable {
  code: string
  message: string
  path: (string | number)[]
  severity: number
  source: string | undefined
  range: string
}

export const comparable = (result: {
  code: string | number
  message: string
  path: readonly (string | number)[]
  severity: number
  source?: string | undefined
  range: { start: { line: number; character: number }; end: { line: number; character: number } }
}): Comparable => ({
  code: String(result.code),
  message: result.message,
  path: [...result.path],
  severity: result.severity,
  source: result.source,
  range: `${result.range.start.line}:${result.range.start.character}-${result.range.end.line}:${result.range.end.character}`,
})

export const spectralRun = async (
  ruleset: SpectralRulesetInstance,
  text: string,
  source: string,
): Promise<Comparable[]> => {
  const spectral = new Spectral({ resolver: createHttpAndFileResolver() })
  spectral.setRuleset(ruleset)
  const results = await spectral.run(new Document(text, Yaml, source))
  return results.map(comparable)
}

const readText = (uri: string): Promise<string> => readFile(uri, "utf8")

/** Parses, bundles and lints a document as fast-lint's library will. */
export const engineRun = async (
  ruleset: SpectralRulesetInstance,
  text: string,
  source: string,
  options: LintOptions = {},
): Promise<Comparable[]> => {
  const entry = parseDocument(text, source)
  const bundled = await bundle(entry, {
    readFile: readText,
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
  })
  const found = detectFormats(entry.data, [...ruleset.formats] as Format[], source)
  const results: LintResult[] = await lint(
    bundled,
    toRuleset(ruleset, found.size === 0 ? null : new Set(found)),
    options,
  )
  return results.map(comparable)
}
