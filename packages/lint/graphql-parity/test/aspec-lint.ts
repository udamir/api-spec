// aspec lint on a parity case (design 16 §16.6.7, stage TG): the case's SDL linted as its own schema with the
// graphql-eslint rule settings written as `@graphql-eslint/<id>` in an `aspec-lint.yaml` (ESLint's `[severity, options]`
// shape), on the tree engine; results as graphql-eslint problems (1-based columns, `fatal` for a syntax error with
// graphql-eslint's prefix). A separate `graphQLConfig.schema` is not read: aspec lint lints the file as the schema.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createLinter, type Result } from "../../library/src/index.ts"
import type { LintInput, Problem } from "../src/index.ts"

const dir = mkdtempSync(join(tmpdir(), "aspec-lint-graphql-parity-"))
let count = 0

const PREFIX = "@graphql-eslint/"

const problemOf = (result: Result): Problem => {
  const { start, end } = result.range
  const { code } = result
  const point = start.line === end.line && start.character === end.character
  // ESLint reports a parser's error at the 0-based column graphql-eslint gives it
  if (code === "parser")
    return {
      rule: "fatal",
      message: `Parsing error: [graphql-eslint] ${result.message}`,
      line: start.line + 1,
      column: start.character,
    }
  return {
    rule: code.startsWith(PREFIX) ? code.slice(PREFIX.length) : code,
    message: result.message,
    line: start.line + 1,
    column: start.character + 1,
    ...(point ? {} : { endLine: end.line + 1, endColumn: end.character + 1 }),
  }
}

/** aspec lint's problems for a case. */
export const aspecLint = async (input: LintInput): Promise<Problem[]> => {
  const rules = Object.fromEntries(
    Object.entries(input.rules).map(([id, options]) => [`${PREFIX}${id}`, ["error", ...options.slice(0, 1)]]),
  )
  const caseDir = join(dir, String(++count))
  mkdirSync(caseDir)
  const config = join(caseDir, "aspec-lint.yaml")
  writeFileSync(config, JSON.stringify({ rules }))
  const linter = createLinter({ ruleset: config, discover: false, engine: "tree" })
  const source = join(caseDir, input.filename?.replace(/[^\w.-]/g, "_") ?? "input.graphql")
  return (await linter.lint({ text: input.code, source })).map(problemOf)
}
