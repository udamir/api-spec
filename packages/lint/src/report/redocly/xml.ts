// Redocly's XML formats: `checkstyle` and `junit`, escaped with Redocly's `xmlEscape` (markup characters as entities,
// C0 controls, DEL and every other non-ASCII UTF-16 code unit as a decimal character reference).

import type { Problem } from "./problem.ts"
import { groupByFile, refOfGroup } from "./text.ts"

const ENTITIES: Readonly<Record<string, string>> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  '"': "&quot;",
  "'": "&apos;",
}

/** Redocly's `xmlEscape`. */
export const xmlEscape = (text: string): string =>
  // oxlint-disable-next-line no-control-regex -- Redocly's pattern escapes control characters
  text.replace(/[<>&"'\u0000-\u001F\u007F\u0080-￿]/gu, (char) => ENTITIES[char] ?? `&#${String(char.charCodeAt(0))};`)

const checkstyleError = (problem: Problem): string => {
  const { line, col } = problem.location.start
  const severity = problem.severity === "warn" ? "warning" : "error"
  return `<error line="${String(line)}" column="${String(col)}" severity="${severity}" message="${xmlEscape(problem.message)}" source="${xmlEscape(problem.ruleId)}" />\n`
}

/** Redocly's `checkstyle` (version 4.3), a `file` element per source. */
export const checkstyle = (problems: readonly Problem[]): string => {
  const files = [...groupByFile(problems).values()].map(
    (group) => `<file name="${xmlEscape(refOfGroup(group))}">\n${group.map(checkstyleError).join("")}</file>\n`,
  )
  return `<?xml version="1.0" encoding="UTF-8"?>\n<checkstyle version="4.3">\n${files.join("")}</checkstyle>\n`
}

const testcase = (problem: Problem): string => {
  const { location } = problem
  const element = problem.severity === "error" ? "error" : "failure"
  const ruleId = xmlEscape(problem.ruleId)
  const message = xmlEscape(problem.message)
  const file = xmlEscape(location.ref)
  const details = [
    `Rule: ${ruleId}`,
    `Severity: ${xmlEscape(problem.severity)}`,
    `File: ${file}`,
    `Line: ${String(location.start.line)}`,
    `Column: ${String(location.start.col)}`,
    `Pointer: ${xmlEscape(location.pointer)}`,
    `Message: ${message}`,
  ]
  return (
    `<testcase classname="${ruleId}" name="${ruleId}" file="${file}" line="${String(location.start.line)}">\n` +
    `<${element} message="${message}" type="${ruleId}">${details.join("\n")}</${element}>\n</testcase>\n`
  )
}

const counts = (problems: readonly Problem[]): string => {
  const errors = problems.filter((problem) => problem.severity === "error").length
  return `tests="${String(problems.length)}" errors="${String(errors)}" failures="${String(problems.length - errors)}"`
}

/** Redocly's `junit`: a test suite per source, a test case per problem (errors as `error`, warnings as `failure`). */
export const junit = (problems: readonly Problem[]): string => {
  const suites = [...groupByFile(problems).values()].map(
    (group) =>
      `<testsuite name="${xmlEscape(refOfGroup(group))}" ${counts(group)}>\n${group.map(testcase).join("")}</testsuite>\n`,
  )
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="redocly lint" ${counts(problems)} skipped="0">\n${suites.join("")}</testsuites>\n`
}
