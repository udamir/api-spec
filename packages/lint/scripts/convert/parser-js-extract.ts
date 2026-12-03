// Reads the `testRule(name, scenarios)` calls of asyncapi/parser-js's ruleset tests
// (packages/parser/test/ruleset/rules/**) without Jest: the spec file's types are stripped, its imports are
// removed, and the code runs in a fresh VM context whose `testRule` records the scenarios instead of asserting.

import { readdirSync, readFileSync } from "node:fs"
import { createRequire, stripTypeScriptTypes } from "node:module"
import { join, relative } from "node:path"
import { runInNewContext } from "node:vm"

const require = createRequire(import.meta.url)

/** One upstream scenario: `errors` are partial results matched with `expect.objectContaining`. */
export interface UpstreamCase {
  readonly name: string
  readonly document: unknown
  readonly errors: readonly Record<string, unknown>[]
}

/** The scenarios of one spec file. */
export interface UpstreamSuite {
  /** Path of the spec file relative to the parser-js repository root. */
  readonly file: string
  /** The parser-js rule name passed to `testRule`. */
  readonly rule: string
  readonly cases: readonly UpstreamCase[]
}

/** `@stoplight/types` DiagnosticSeverity, re-exported by parser-js's tester. */
const DIAGNOSTIC_SEVERITY = { Error: 0, Warning: 1, Information: 2, Hint: 3 }

/** parser-js `src/constants.ts`: the last key of `@asyncapi/specs` schemas (parser-js pins 6.11.1, as fast-lint). */
const lastVersion = (): string => {
  const specs = require("@asyncapi/specs") as { schemas: Record<string, unknown> }
  return Object.keys(specs.schemas).at(-1) ?? ""
}

const specFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return specFiles(path)
      return /\.(spec|test)\.ts$/.test(entry.name) ? [path] : []
    })
    .sort()

/** Deep copy into this realm, with the same JSON round trip parser-js's tester applies to documents. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value)) as unknown

const toCase = (raw: unknown): UpstreamCase => {
  const value = plain(raw) as { name?: unknown; document?: unknown; errors?: unknown }
  const errors = Array.isArray(value.errors) ? (value.errors as Record<string, unknown>[]) : []
  return { name: String(value.name), document: value.document, errors }
}

const readSuite = (repo: string, path: string): UpstreamSuite[] => {
  const code = stripTypeScriptTypes(readFileSync(path, "utf8")).replace(/^import [^\n]*$/gm, "")
  const suites: UpstreamSuite[] = []
  const file = relative(repo, path).split("\\").join("/")
  const testRule = (rule: string, cases: readonly unknown[]): void => {
    suites.push({ file, rule, cases: cases.map(toCase) })
  }
  runInNewContext(code, { testRule, DiagnosticSeverity: DIAGNOSTIC_SEVERITY, lastVersion: lastVersion() })
  return suites
}

/** Every `testRule` call of the parser-js ruleset tests, in file order. */
export const readUpstream = (repo: string): UpstreamSuite[] =>
  specFiles(join(repo, "packages/parser/test/ruleset/rules")).flatMap((path) => readSuite(repo, path))
