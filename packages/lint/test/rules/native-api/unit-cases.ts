// Redocly CLI 2.87.0's unit tests of the C4b rules as fixtures (`scripts/convert/redocly-api-rule-tests.ts`): each case
// is linted in memory with its rules compiled through the catalog under the Redocly profile, and its problems are
// compared with Redocly's by rule, file, pointer, key flag and message.

import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { JsonPath } from "../../../src/core/index.ts"
import { parseDocument } from "../../../src/parse/index.ts"
import { lint } from "../../../src/engine/index.ts"
import { bundle } from "../../../src/resolve/index.ts"
import { compare, compileRedocly, problemKey, type Comparison, type Problem, type RedoclyRules } from "./harness.ts"

export interface UnitCase {
  readonly source: string
  readonly name: string
  readonly file: string
  readonly document: string
  readonly files: Readonly<Record<string, string>>
  readonly rules: RedoclyRules
  readonly expected: readonly {
    readonly rule: string
    readonly file: string
    readonly pointer: string
    readonly onKey: boolean
    readonly message: string
  }[]
}

export const unitCases = (): UnitCase[] =>
  (
    JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/native-api/redocly-rule-tests.json"), "utf8")) as {
      cases: UnitCase[]
    }
  ).cases

const ROOT = "/virtual"

const unescape = (segment: string): string => {
  const text = segment.replaceAll("~1", "/").replaceAll("~0", "~")
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const pathOf = (pointer: string): JsonPath =>
  pointer === "#/" || pointer === "" ? [] : pointer.replace(/^#\//, "").split("/").map(unescape)

/** The case's expected problems in the harness's form. */
export const expectedOf = (item: UnitCase): Problem[] =>
  item.expected.map((problem) => ({
    rule: problem.rule,
    file: `${ROOT}/${problem.file.replace(/^\//, "")}`,
    path: pathOf(problem.pointer),
    onKey: problem.onKey,
    message: problem.message,
  }))

/** fast-lint's problems for the case (an in-memory file; other files cannot be read). */
export const actualOf = async (item: UnitCase): Promise<Problem[]> => {
  const file = `${ROOT}/${item.file.replace(/^\//, "")}`
  const ruleset = await compileRedocly(item.rules)
  const bundled = await bundle(parseDocument(item.document, file), {
    readFile: (uri) => {
      const name = uri.startsWith(`${ROOT}/`) ? uri.slice(ROOT.length + 1) : uri
      return Object.hasOwn(item.files, name)
        ? Promise.resolve(item.files[name] ?? "")
        : Promise.reject(new Error(`ENOENT: no such file or directory, open '${uri}'`))
    },
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
  })
  const codes = new Set(Object.values(ruleset.rules).map((rule) => rule.code ?? rule.name))
  return (await lint(bundled, ruleset, { referenceDiagnostics: "none" }))
    .filter((result) => codes.has(result.code))
    .map((result) => ({
      rule: result.code,
      file: result.source ?? file,
      path: result.path,
      onKey: result.onKey === true,
      message: result.message,
    }))
}

export const runCase = async (item: UnitCase): Promise<Comparison> => compare(expectedOf(item), await actualOf(item))

export { problemKey }
