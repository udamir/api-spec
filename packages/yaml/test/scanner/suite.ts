// The YAML test suite (data-2022-01-17) against the event parser: a valid case passes when its events equal
// `test.event` line for line, an invalid case (`error` file) when the parser throws a `YamlSyntaxError`.
//   node --conditions=source test/scanner/suite.ts [id...]   prints the score and each failure

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { YamlSyntaxError } from "../../src/scanner/error.ts"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { eventLines } from "./event-text.ts"

export interface EventCase {
  readonly id: string
  readonly name: string
  readonly text: string
  readonly invalid: boolean
  readonly events: string
}

const caseDirectories = (dir: string, depth = 0): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (!statSync(path).isDirectory() || !(depth === 0 ? /^[0-9A-Z]{4}$/ : /^\d+$/).test(name)) return []
    return existsSync(join(path, "in.yaml")) ? [path] : caseDirectories(path, depth + 1)
  })

export const eventCases = (): EventCase[] =>
  caseDirectories(YAML_TEST_SUITE)
    .sort()
    .map((dir) => ({
      id: relative(YAML_TEST_SUITE, dir),
      name: existsSync(join(dir, "===")) ? readFileSync(join(dir, "==="), "utf8").trim() : "",
      text: readFileSync(join(dir, "in.yaml"), "utf8"),
      invalid: existsSync(join(dir, "error")),
      events: readFileSync(join(dir, "test.event"), "utf8").trimEnd(),
    }))

export interface CaseResult {
  readonly passed: boolean
  readonly detail: string
}

export const runCase = (test: EventCase): CaseResult => {
  let lines: string[]
  try {
    lines = eventLines(test.text)
  } catch (error) {
    if (!(error instanceof YamlSyntaxError)) return { passed: false, detail: `crash: ${String(error)}` }
    return { passed: test.invalid, detail: error.message }
  }
  if (test.invalid) return { passed: false, detail: "no error" }
  const actual = lines.join("\n")
  if (actual === test.events) return { passed: true, detail: "" }
  const expected = test.events.split("\n")
  const at = expected.findIndex((line, i) => line !== lines[i])
  const index = at === -1 ? expected.length : at
  return { passed: false, detail: `event ${index}: expected ${expected[index]}, got ${lines[index]}` }
}

if (import.meta.main) {
  const only = process.argv.slice(2)
  const cases = eventCases().filter((test) => only.length === 0 || only.some((id) => test.id.startsWith(id)))
  let valid = 0
  let validPassed = 0
  let invalidPassed = 0
  for (const test of cases) {
    const result = runCase(test)
    if (test.invalid) invalidPassed += result.passed ? 1 : 0
    else {
      valid++
      validPassed += result.passed ? 1 : 0
    }
    if (!result.passed || only.length > 0) {
      console.log(
        `${result.passed ? "ok  " : "FAIL"} ${test.id} ${test.invalid ? "(invalid) " : ""}${test.name}: ${result.detail}`,
      )
    }
  }
  console.log(`valid ${validPassed}/${valid}, invalid ${invalidPassed}/${cases.length - valid}`)
}
