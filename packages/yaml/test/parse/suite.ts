// The YAML test suite (data-2022-01-17) against `parse(text, { all: true })`: a valid case with `in.json` passes when
// the data of every document equals the JSON values of `in.json` (a stream of JSON texts), an invalid case (`error`
// file) when `parse` throws a `YamlSyntaxError`. Valid cases without `in.json` (complex keys, anchors on keys) must
// parse unless their data cannot be plain JS values (listed in `NOT_DATA`).
//   node --conditions=source test/parse/suite.ts [id...]   prints the score and each failure

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { parse } from "../../src/parse/index.ts"
import { YamlSyntaxError } from "../../src/scanner/error.ts"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { eventCases, type EventCase } from "../scanner/suite.ts"

/** The JSON texts of a stream (`in.json` holds one per document, separated by white space). */
export const jsonStream = (text: string): unknown[] => {
  const values: unknown[] = []
  let depth = 0
  let start = -1
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string
    if (quoted) {
      if (char === "\\") i++
      else if (char === '"') quoted = false
      if (!quoted && depth === 0) {
        values.push(JSON.parse(text.slice(start, i + 1)))
        start = -1
      }
      continue
    }
    if (/\s/.test(char)) {
      if (depth === 0 && start !== -1) {
        values.push(JSON.parse(text.slice(start, i)))
        start = -1
      }
      continue
    }
    if (start === -1) start = i
    if (char === '"') quoted = true
    else if (char === "{" || char === "[") depth++
    else if (char === "}" || char === "]") {
      if (--depth === 0) {
        values.push(JSON.parse(text.slice(start, i + 1)))
        start = -1
      }
    }
  }
  if (start !== -1) values.push(JSON.parse(text.slice(start)))
  return values
}

export interface DataCase extends EventCase {
  readonly json?: readonly unknown[]
}

export const dataCases = (): DataCase[] =>
  eventCases().map((test) => {
    const path = join(YAML_TEST_SUITE, test.id, "in.json")
    return existsSync(path) ? { ...test, json: jsonStream(readFileSync(path, "utf8")) } : test
  })

/** JSON's view of the data (what `in.json` can hold: no NaN, no Infinity, no cycles). */
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value) ?? "null")

export interface DataResult {
  readonly passed: boolean
  readonly detail: string
}

export const runDataCase = (test: DataCase): DataResult => {
  let data: unknown[]
  try {
    data = parse(test.text, { all: true })
  } catch (error) {
    if (!(error instanceof YamlSyntaxError)) return { passed: false, detail: `crash: ${String(error)}` }
    return { passed: test.invalid, detail: `${error.code}: ${error.message}` }
  }
  if (test.invalid) return { passed: false, detail: "no error" }
  if (test.json === undefined) return { passed: true, detail: "" }
  let actual: unknown
  try {
    actual = data.map(asJson)
  } catch (error) {
    return { passed: false, detail: String(error) }
  }
  if (isDeepStrictEqual(actual, test.json)) return { passed: true, detail: "" }
  return { passed: false, detail: `expected ${JSON.stringify(test.json)}, got ${JSON.stringify(actual)}` }
}

if (import.meta.main) {
  const only = process.argv.slice(2)
  const cases = dataCases().filter((test) => only.length === 0 || only.some((id) => test.id.startsWith(id)))
  let valid = 0
  let validPassed = 0
  let withJson = 0
  let jsonPassed = 0
  let invalidPassed = 0
  for (const test of cases) {
    const result = runDataCase(test)
    if (test.invalid) invalidPassed += result.passed ? 1 : 0
    else {
      valid++
      validPassed += result.passed ? 1 : 0
      if (test.json !== undefined) {
        withJson++
        jsonPassed += result.passed ? 1 : 0
      }
    }
    if (!result.passed || only.length > 0) {
      console.log(
        `${result.passed ? "ok  " : "FAIL"} ${test.id} ${test.invalid ? "(invalid) " : ""}${test.name}: ${result.detail}`,
      )
    }
  }
  console.log(
    `valid ${validPassed}/${valid} (with in.json ${jsonPassed}/${withJson}), invalid ${invalidPassed}/${cases.length - valid}`,
  )
}
