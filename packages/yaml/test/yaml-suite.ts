// The official YAML test suite (data-2022-01-17) as a conformance score: a case with an `error` file passes when the
// parser reports an error; a case with a single-document `in.json` passes when the data equals it and no error is
// reported; other valid cases (several documents, no JSON) count as valid without a data check. Used for this parser,
// yaml-ast-parser and the other parsers of the benchmark (`test/bench/competitors.ts`).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { isDeepStrictEqual } from "node:util"
import { join, relative } from "node:path"
import { YAML_TEST_SUITE } from "./corpora.ts"

export interface SuiteCase {
  readonly id: string
  readonly text: string
  readonly invalid: boolean
  /** The expected data of a single-document valid case. */
  readonly json?: { readonly value: unknown }
}

/** The case directories: `<ID>/` or `<ID>/<NN>/` (the `name/` and `tags/` trees link to the same cases). */
const caseDirectories = (dir: string, depth = 0): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (!statSync(path).isDirectory() || !(depth === 0 ? /^[0-9A-Z]{4}$/ : /^\d+$/).test(name)) return []
    return existsSync(join(path, "in.yaml")) ? [path] : caseDirectories(path, depth + 1)
  })

/** A JSON text of exactly one value, or undefined (several documents' values, or none). */
const singleJson = (text: string): { value: unknown } | undefined => {
  try {
    return { value: JSON.parse(text) as unknown }
  } catch {
    return undefined
  }
}

export const suiteCases = (): SuiteCase[] =>
  caseDirectories(YAML_TEST_SUITE)
    .sort()
    .map((dir) => {
      const json = existsSync(join(dir, "in.json")) ? singleJson(readFileSync(join(dir, "in.json"), "utf8")) : undefined
      return {
        id: relative(YAML_TEST_SUITE, dir),
        text: readFileSync(join(dir, "in.yaml"), "utf8"),
        invalid: existsSync(join(dir, "error")),
        ...(json === undefined ? {} : { json }),
      }
    })

/** What a parser gives for a case: the data, whether it reported an error, or the exception it threw. */
export interface Outcome {
  readonly data?: unknown
  readonly error: boolean
  readonly threw?: string
}

export interface Score {
  readonly valid: number
  readonly validPassed: number
  readonly invalid: number
  readonly invalidPassed: number
  readonly threw: number
  readonly failed: readonly string[]
}

/** Whether a parser's outcome passes a case. */
export const passes = (test: SuiteCase, outcome: Outcome): boolean => {
  if (test.invalid) return outcome.error || outcome.threw !== undefined
  if (outcome.threw !== undefined || outcome.error) return false
  return test.json === undefined || isDeepStrictEqual(JSON.parse(JSON.stringify(outcome.data ?? null)), test.json.value)
}

export const score = (cases: readonly SuiteCase[], run: (text: string) => Outcome): Score => {
  let validPassed = 0
  let invalidPassed = 0
  let threw = 0
  const failed: string[] = []
  for (const test of cases) {
    let outcome: Outcome
    try {
      outcome = run(test.text)
    } catch (error) {
      outcome = { error: false, threw: (error as Error).message }
    }
    if (outcome.threw !== undefined) threw++
    if (!passes(test, outcome)) failed.push(test.id)
    else if (test.invalid) invalidPassed++
    else validPassed++
  }
  const invalid = cases.filter((test) => test.invalid).length
  return { valid: cases.length - invalid, validPassed, invalid, invalidPassed, threw, failed }
}
