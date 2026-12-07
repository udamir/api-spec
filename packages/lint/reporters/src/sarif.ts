// Spectral's `sarif` format (SARIF 2.1.0 as node-sarif-builder 2.0.3 writes it), with fast-lint as the tool.

import type { LintResult } from "@api-spec/lint-core"

import { relativeSource } from "./machine.ts"
import { posixExtname } from "./paths.ts"
import { LANGUAGE_TABLE } from "./sarif-languages.ts"
import type { FormatOptions, RuleMeta } from "./types.ts"

let languages: ReadonlyMap<string, string> | undefined

const languageTable = (): ReadonlyMap<string, string> => {
  if (languages === undefined) {
    const map = new Map<string, string>()
    for (const entry of LANGUAGE_TABLE.split(/[;\n]/)) {
      const colon = entry.lastIndexOf(":")
      for (const extension of entry.slice(colon + 1).split(",")) map.set(extension, entry.slice(0, colon))
    }
    languages = map
  }
  return languages
}

/** Empty object: node-sarif-builder reads the language from a plain object, so `__proto__` finds `Object.prototype`. */
type PrototypeLanguage = Record<string, never>

/**
 * node-sarif-builder's `EXTENSIONS_LANGUAGES[ext] || 'unknown'`. With `compat`, an extension named like an
 * `Object.prototype` member reads that member as node-sarif-builder does: `{}` for `__proto__`, and the functions,
 * which `JSON.stringify` leaves out (undefined here).
 */
const sourceLanguage = (uri: string, compat: boolean): string | PrototypeLanguage | undefined => {
  const extension = posixExtname(uri).replace(".", "")
  const language = languageTable().get(extension)
  if (language !== undefined) return language
  if (!compat) return "unknown"
  if (extension === "__proto__") return {}
  return extension in Object.prototype ? undefined : "unknown"
}

const LEVELS = ["error", "warning", "note", "note"] as const

const sarifRule = (rule: RuleMeta): object => ({
  id: rule.name,
  shortDescription: { text: rule.description || "No description." },
  ...(rule.documentationUrl ? { helpUri: rule.documentationUrl } : {}),
})

interface Context {
  readonly options: FormatOptions
  readonly ruleIndexes: ReadonlyMap<string, number>
  readonly artifacts: Map<string, number>
}

const region = (result: LintResult): object => {
  const startLine = result.range.start.line + 1
  return {
    startLine,
    startColumn: result.range.start.character + 1 || 1,
    endLine: result.range.end.line + 1 || startLine,
    endColumn: result.range.end.character + 1 || 1,
  }
}

const sarifResult = (result: LintResult, context: Context): object => {
  const uri = relativeSource(result, context.options)
  const index = context.artifacts.get(uri) ?? context.artifacts.size
  context.artifacts.set(uri, index)
  const ruleIndex = context.ruleIndexes.get(result.code)
  return {
    level: LEVELS[result.severity],
    message: { text: result.documentationUrl ? `${result.message} -- ${result.documentationUrl}` : result.message },
    ruleId: result.code,
    locations: [{ physicalLocation: { artifactLocation: { uri, index }, region: region(result) } }],
    ...(ruleIndex === undefined ? {} : { ruleIndex }),
  }
}

const driver = (rules: readonly RuleMeta[], options: FormatOptions): object => ({
  name: "aspec",
  rules: rules.map(sarifRule),
  ...(options.toolVersion === undefined ? {} : { version: options.toolVersion }),
  ...(options.toolInformationUri === undefined ? {} : { informationUri: options.toolInformationUri }),
})

/**
 * Spectral's `sarif`: one run with the rules of `options.rules`, one result per lint result and one artifact per
 * distinct file, 2-space indented. The tool is fast-lint (`toolVersion`, `toolInformationUri`) instead of Spectral.
 */
export const sarif = (results: readonly LintResult[], options: FormatOptions): string => {
  const rules = options.rules ?? []
  const ruleIndexes = new Map<string, number>()
  rules.forEach((rule, i) => {
    if (!ruleIndexes.has(rule.name)) ruleIndexes.set(rule.name, i)
  })
  const context: Context = { options, ruleIndexes, artifacts: new Map() }
  const sarifResults = results.map((result) => sarifResult(result, context))
  const artifacts = [...context.artifacts.keys()].map((uri) => ({
    sourceLanguage: sourceLanguage(uri, options.spectralCompat === true),
    location: { uri },
  }))
  const log = {
    $schema: "http://json.schemastore.org/sarif-2.1.0-rtm.6.json",
    version: "2.1.0",
    runs: [{ tool: { driver: driver(rules, options) }, results: sarifResults, artifacts }],
  }
  return JSON.stringify(log, null, 2)
}
