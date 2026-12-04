// Examples for the generated rule documentation (`rule-docs.ts`): candidate documents from the converted vendor test
// suites (Spectral's rule tests, Spectral's Arazzo tests, parser-js's tests, Redocly's rule unit tests, the Spectral
// OWASP ruleset's tests), each linted with the native rule alone. A rule's failing example is its smallest candidate
// the native rule reports on, its passing example the smallest one it does not; documents are shown as YAML.

import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { gunzipSync } from "node:zlib"
import { parse, safeStringify } from "@stoplight/yaml"
import type { Ruleset } from "../../packages/core/src/index.ts"
import { lint } from "../../packages/fast-lint/src/index.ts"
import type { Catalog, Vendor } from "../../packages/rulesets/src/index.ts"
import { aliasTable } from "../../packages/rulesets/src/index.ts"

const ROOT = resolve(import.meta.dirname, "../..")

/** A document of a vendor test that names one vendor rule. */
export interface Candidate {
  readonly vendor: Vendor
  readonly id: string
  /** The test the document comes from (repository path and case name). */
  readonly origin: string
  readonly yaml: string
  /** The vendor's test expects no result of the rule on it (a valid case). */
  readonly valid: boolean
}

/** One reported result of an example, as the page shows it. */
export interface ExampleResult {
  readonly line: number
  readonly character: number
  readonly code: string
  readonly message: string
  readonly pointer: string
}

export interface RuleExample {
  readonly candidate: Candidate
  readonly results: readonly ExampleResult[]
}

export interface RuleExamples {
  readonly failing?: RuleExample
  readonly passing?: RuleExample
}

/** At most this many lines are shown; larger documents are not used as examples. */
const MAX_LINES = 80

type Json = Record<string, unknown>

const readJson = (file: string): unknown => {
  const text = readFileSync(file)
  return JSON.parse((file.endsWith(".gz") ? gunzipSync(text) : text).toString("utf8")) as unknown
}

const listJson = (directory: string): string[] =>
  readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => join(directory, name))

/** A single document as YAML text (JSON documents converted), or undefined for several documents or a parse error. */
const yamlOf = (documents: unknown): string | undefined => {
  if (typeof documents !== "object" || documents === null) return undefined
  const texts = Object.values(documents)
  if (texts.length !== 1 || typeof texts[0] !== "string") return undefined
  const text = texts[0].trim()
  if (text.includes("$ref") && /\$ref["']?\s*:\s*["']?[^#"'\s]/.test(text)) return undefined
  try {
    const yaml = /^[[{]/.test(text) ? safeStringify(JSON.parse(text), { indent: 2, lineWidth: 120 }).trim() : text
    if (typeof parse(yaml) !== "object") return undefined
    return yaml.split("\n").length > MAX_LINES ? undefined : yaml
  } catch {
    return undefined
  }
}

const caseOrigin = (source: unknown, fallback: string): string => {
  const item = (source ?? {}) as Json
  const file = typeof item["file"] === "string" ? item["file"] : fallback
  return typeof item["case"] === "string" ? `${file} ("${item["case"]}")` : file
}

const isEmptyList = (value: unknown): boolean => Array.isArray(value) && value.length === 0

/** A scenario whose expected results (or Spectral's recorded ones) are none. */
const expectsNone = (item: Json): boolean =>
  isEmptyList(((item["expect"] ?? {}) as Json)["results"]) ||
  (item["expect"] == null && isEmptyList(((item["spectral"] ?? {}) as Json)["results"]))

/** Spectral-format scenarios (`{ rule, documents, source }`): Spectral's, Spectral's Arazzo and parser-js's tests. */
const scenarioCandidates = (directory: string, vendor: Vendor): Candidate[] =>
  listJson(directory).flatMap((file) => {
    const cases = readJson(file)
    return (Array.isArray(cases) ? cases : []).flatMap((item: Json): Candidate[] => {
      const yaml = yamlOf(item["documents"])
      const id = item["rule"]
      if (yaml === undefined || typeof id !== "string") return []
      return [{ vendor, id, origin: caseOrigin(item["source"], file), yaml, valid: expectsNone(item) }]
    })
  })

/** Redocly CLI's rule unit tests with one configured rule. */
const redoclyCandidates = (): Candidate[] => {
  const { cases } = readJson(join(ROOT, "packages/cli/test/fixtures/redocly-parity/unit.json")) as { cases: Json[] }
  return cases.flatMap((item): Candidate[] => {
    const rules = Object.keys(((item["config"] ?? {}) as Json)["rules"] ?? {})
    const yaml = yamlOf(item["documents"])
    const [id] = rules
    if (rules.length !== 1 || id === undefined || yaml === undefined) return []
    const origin = `Redocly CLI ${String(item["file"])} ("${String(item["name"])}")`
    return [{ vendor: "redocly", id, origin, yaml, valid: isEmptyList(item["problems"]) }]
  })
}

/** The Spectral OWASP ruleset's tests (one rule per case). */
const owaspCandidates = (): Candidate[] =>
  listJson(join(ROOT, "packages/fast-lint/test/fixtures/rulesets-owasp")).flatMap((file) => {
    const cases = readJson(file) as Json[]
    return cases.flatMap((item): Candidate[] => {
      const [id] = Object.keys(((item["ruleset"] ?? {}) as Json)["rules"] ?? {})
      const yaml = yamlOf(item["documents"])
      if (id === undefined || yaml === undefined) return []
      return [
        { vendor: "spectral-owasp", id, origin: caseOrigin(item["source"], file), yaml, valid: expectsNone(item) },
      ]
    })
  })

const FIXTURES = join(ROOT, "packages/rulesets/test/fixtures")

/** Every candidate document, in a stable order. */
export const candidates = (): Candidate[] => [
  ...scenarioCandidates(join(FIXTURES, "spectral-rulesets/oas"), "spectral"),
  ...scenarioCandidates(join(FIXTURES, "spectral-rulesets/asyncapi"), "spectral"),
  ...scenarioCandidates(join(FIXTURES, "spectral-arazzo"), "spectral"),
  ...scenarioCandidates(join(FIXTURES, "parser-js"), "asyncapi-parser"),
  ...redoclyCandidates(),
  ...owaspCandidates(),
]

/** The candidates of each catalog rule (by its vendor aliases), smallest first. */
export const candidatesByRule = (catalog: Catalog, all: readonly Candidate[]): Map<string, Candidate[]> => {
  const byRule = new Map<string, Candidate[]>()
  for (const candidate of all)
    for (const ref of aliasTable(catalog, candidate.vendor).get(candidate.id) ?? []) {
      const list = byRule.get(ref.rule.id) ?? []
      if (!list.some((item) => item.yaml === candidate.yaml)) list.push(candidate)
      byRule.set(ref.rule.id, list)
    }
  for (const list of byRule.values())
    list.sort((a, b) => a.yaml.length - b.yaml.length || a.origin.localeCompare(b.origin, "en"))
  return byRule
}

/** The rule's results on a candidate; undefined when the document is not one the rule's formats know. */
const resultsOn = async (
  candidate: Candidate,
  ruleset: Ruleset,
  rule: string,
): Promise<ExampleResult[] | undefined> => {
  const results = await lint({ text: candidate.yaml, source: null }, { ruleset, discover: false })
  const unusable = new Set(["unrecognized-format", "parser", "rule-error"])
  if (results.some((result) => unusable.has(result.code))) return undefined
  const codes = new Set(Object.values(ruleset.rules).map((item) => item.code ?? item.name))
  return results
    .filter((result) => result.canonical === rule || codes.has(result.code))
    .map((result) => ({
      line: result.range.start.line + 1,
      character: result.range.start.character + 1,
      code: result.code,
      message: result.message,
      pointer: result.pointer,
    }))
}

/**
 * The smallest failing and passing examples of a rule among its candidates, linted in size order until both are found:
 * a passing example is a document the vendor's test expects no result on, else any document without results.
 */
export const examplesOf = async (rule: string, ruleset: Ruleset, list: readonly Candidate[]): Promise<RuleExamples> => {
  let failing: RuleExample | undefined
  let passing: RuleExample | undefined
  let quiet: RuleExample | undefined
  for (const candidate of list) {
    if (failing !== undefined && passing !== undefined) break
    const results = await resultsOn(candidate, ruleset, rule)
    if (results === undefined) continue
    if (results.length > 0) failing ??= { candidate, results }
    else if (candidate.valid) passing ??= { candidate, results }
    else quiet ??= { candidate, results }
  }
  passing ??= quiet
  return { ...(failing === undefined ? {} : { failing }), ...(passing === undefined ? {} : { passing }) }
}
