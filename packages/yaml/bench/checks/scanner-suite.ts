// The YAML test suite (data-2022-01-17) against the event parser (`../../test/scanner/suite.ts`: a valid case passes when
// its events equal `test.event` line for line, an invalid case when the parser throws a `YamlSyntaxError`).
//   node --conditions=source checks/scanner-suite.ts [id...]   (`pnpm scanner:suite`)
// Prints the score and each failure (every case named with ids); writes `results/scanner-suite.json` for the whole
// suite.

import { eventCases, runCase } from "../../test/scanner/suite.ts"
import { writeResult } from "../lib/results.ts"

const only = process.argv.slice(2)
const cases = eventCases().filter((test) => only.length === 0 || only.some((id) => test.id.startsWith(id)))
let valid = 0
let validPassed = 0
let invalidPassed = 0
const failures: { id: string; detail: string }[] = []
for (const test of cases) {
  const result = runCase(test)
  if (test.invalid) invalidPassed += result.passed ? 1 : 0
  else {
    valid++
    validPassed += result.passed ? 1 : 0
  }
  if (!result.passed) failures.push({ id: test.id, detail: result.detail })
  if (!result.passed || only.length > 0) {
    console.log(
      `${result.passed ? "ok  " : "FAIL"} ${test.id} ${test.invalid ? "(invalid) " : ""}${test.name}: ${result.detail}`,
    )
  }
}
console.log(`valid ${validPassed}/${valid}, invalid ${invalidPassed}/${cases.length - valid}`)
if (only.length === 0)
  writeResult("scanner-suite", { valid, validPassed, invalid: cases.length - valid, invalidPassed, failures })
