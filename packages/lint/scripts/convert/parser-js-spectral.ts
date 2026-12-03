// The Spectral 6.17.1 oracle for the parser-js fixtures: `spectral:asyncapi` with every rule off except the
// mapped ones, run on the fixture document, and the comparison with parser-js's own expectation.

import { createRequire } from "node:module"

const require = createRequire(import.meta.url)

/** A recorded Spectral result: the fields fast-lint must reproduce. */
export interface RecordedResult {
  readonly code: string | number
  readonly message: string
  readonly path: readonly (string | number)[]
  readonly severity: number
  readonly source: string | undefined
  readonly range: unknown
}

interface SpectralInstance {
  setRuleset: (ruleset: unknown) => void
  run: (document: unknown) => Promise<RecordedResult[]>
}
const core = require("@stoplight/spectral-core") as {
  Spectral: new () => SpectralInstance
  Document: new (text: string, parser: unknown, source: string) => unknown
}
const parsers = require("@stoplight/spectral-parsers") as { Json: unknown }
const rulesets = require("@stoplight/spectral-rulesets") as { asyncapi: unknown }

/** The ruleset of a mapped case, as written in the fixture (`spectral:asyncapi` is the built-in ruleset). */
export const fixtureRuleset = (extendsName: string, rules: readonly string[]): Record<string, unknown> => ({
  extends: [[extendsName, "off"]],
  rules: Object.fromEntries(rules.map((rule) => [rule, true])),
})

const pick = (result: RecordedResult): RecordedResult => ({
  code: result.code,
  message: result.message,
  path: result.path,
  severity: result.severity,
  source: result.source,
  range: result.range,
})

/** Runs Spectral 6.17.1 with `spectral:asyncapi` restricted to `rules`; Spectral sorts its results itself. */
export const runSpectral = async (
  text: string,
  source: string,
  rules: readonly string[],
): Promise<{ results: RecordedResult[] } | { error: string }> => {
  const spectral = new core.Spectral()
  spectral.setRuleset({ ...fixtureRuleset("", rules), extends: [[rulesets.asyncapi, "off"]] })
  try {
    const results = await spectral.run(new core.Document(text, parsers.Json, source))
    return { results: results.map(pick) }
  } catch (error) {
    return { error: errorText(error) }
  }
}

/** The message of a thrown error; nimma's AggregateError carries the failing rule function in its `errors`. */
const errorText = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error)
  const inner = error instanceof AggregateError ? (error.errors as unknown[]).map(errorText) : []
  return [error.message, ...inner].join(": ")
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** `expect.objectContaining(expected)`; `code` is skipped because parser-js and Spectral name rules differently. */
const contains = (actual: RecordedResult, expected: Record<string, unknown>): boolean => {
  const fields = actual as unknown as Record<string, unknown>
  return Object.entries(expected).every(([key, value]) => key === "code" || same(fields[key], value))
}

const show = (value: unknown): string => (Array.isArray(value) ? value.join(".") : JSON.stringify(value))

const firstDifference = (actual: readonly RecordedResult[], expected: readonly Record<string, unknown>[]): string => {
  const fields = actual as unknown as readonly Record<string, unknown>[]
  for (const [index, want] of expected.entries()) {
    const got = fields[index] ?? {}
    const keys = Object.keys(want).filter((name) => name !== "code" && !same(got[name], want[name]))
    const parts = keys.map((key) => `${key}: upstream ${show(want[key])} / Spectral ${show(got[key])}`)
    if (parts.length > 0) return `#${index} ${parts.join("; ")}`
  }
  return "results differ"
}

const unordered = (actual: readonly RecordedResult[], expected: readonly Record<string, unknown>[]): boolean => {
  const left = [...actual]
  return expected.every((want) => {
    const index = left.findIndex((got) => contains(got, want))
    if (index < 0) return false
    left.splice(index, 1)
    return true
  })
}

/**
 * Compares parser-js's expectation (results of its rule, each `objectContaining` the expected fields, same count and
 * order) with Spectral's results of the mapped rules; returns a short reason when they differ.
 */
export const divergence = (
  actual: readonly RecordedResult[],
  expected: readonly Record<string, unknown>[],
): string | undefined => {
  if (actual.length !== expected.length) {
    const detail = actual.length > 0 && expected.length > 0 ? `; ${firstDifference(actual, expected)}` : ""
    return `upstream ${expected.length} result(s), Spectral ${actual.length}${detail}`
  }
  if (expected.every((want, index) => actual[index] !== undefined && contains(actual[index], want))) return undefined
  if (unordered(actual, expected)) return "same results in a different order"
  return firstDifference(actual, expected)
}
