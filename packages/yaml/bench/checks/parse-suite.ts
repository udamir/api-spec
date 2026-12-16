// The YAML test suite (data-2022-01-17) against `parse(text, { all: true })` (`../../test/parse/suite.ts`: a valid case
// with `in.json` passes when the data of every document equals it, an invalid case when `parse` throws a
// `YamlSyntaxError`).
//   node --conditions=source checks/parse-suite.ts [id...]   (`pnpm parse:suite`)
// Prints the score and each failure (every case named with ids); writes `results/parse-suite.json` for the whole suite.

import { dataCases, runDataCase } from "../../test/parse/suite.ts"
import { writeResult } from "../lib/results.ts"

const only = process.argv.slice(2)
const cases = dataCases().filter((test) => only.length === 0 || only.some((id) => test.id.startsWith(id)))
let valid = 0
let validPassed = 0
let withJson = 0
let jsonPassed = 0
let invalidPassed = 0
const failures: { id: string; detail: string }[] = []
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
  if (!result.passed) failures.push({ id: test.id, detail: result.detail })
  if (!result.passed || only.length > 0) {
    console.log(
      `${result.passed ? "ok  " : "FAIL"} ${test.id} ${test.invalid ? "(invalid) " : ""}${test.name}: ${result.detail}`,
    )
  }
}
const invalid = cases.length - valid
console.log(
  `valid ${validPassed}/${valid} (with in.json ${jsonPassed}/${withJson}), invalid ${invalidPassed}/${invalid}`,
)
if (only.length === 0)
  writeResult("parse-suite", { valid, validPassed, withJson, jsonPassed, invalid, invalidPassed, failures })
