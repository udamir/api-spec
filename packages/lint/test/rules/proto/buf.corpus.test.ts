// Differential test against buf lint's own expectations: the fixtures converted from buf v1.75.0's lint tests
// (scripts/convert/functions-buf-lint.ts) run the active rules of each test's buf.yaml on the ProtoAPI document of its
// module, apply comment ignores (the adapters' directives) and buf.yaml `ignore` / `ignore_only` as the engine will,
// locate the results through the source map and compare them with buf's annotations: rule, file and line; then
// column; then the whole span.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { escapePointerToken } from "../../../src/core/index.ts"
import type { DocumentView, FunctionContext, FunctionResult, JsonPath, Range } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { BUF_LINT_RULES } from "../../../src/rules/buf/index.ts"

const FIXTURES = join(import.meta.dirname, "fixtures/buf")

interface Span {
  readonly file: string
  readonly start: { readonly line: number; readonly column: number }
  readonly end: { readonly line: number; readonly column: number }
}

interface Expected {
  readonly code: string
  readonly file: string
  readonly startLine: number | null
  readonly startColumn: number | null
  readonly endLine: number | null
  readonly endColumn: number | null
}

interface Fixture {
  readonly id: string
  readonly ruleset: {
    readonly rules: readonly string[]
    readonly options: Record<string, unknown>
    readonly ignore: readonly string[]
    readonly ignoreOnly: Readonly<Record<string, readonly string[]>>
  }
  readonly protoapi: {
    readonly document: unknown
    readonly sourceMap: Readonly<Record<string, Span>>
    readonly ownFiles: readonly string[]
    readonly lintedFiles: readonly string[]
    readonly directives: readonly { readonly path: JsonPath; readonly rules: readonly string[] }[]
  }
  readonly expect: { readonly results: readonly Expected[] }
}

const fixtures = (): Fixture[] =>
  existsSync(FIXTURES)
    ? readdirSync(FIXTURES)
        .filter((file) => file.endsWith(".json"))
        .sort()
        .map((file) => JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as Fixture)
    : []

const pointer = (path: JsonPath): string => `#${path.map((s) => `/${escapePointerToken(String(s))}`).join("")}`

const entry = (fixture: Fixture, path: JsonPath, closest: boolean): Span | undefined => {
  for (let length = path.length; length > 0; length--) {
    const found = fixture.protoapi.sourceMap[pointer(path.slice(0, length))]
    if (found !== undefined || !closest) return found
  }
  return undefined
}

const view = (fixture: Fixture): DocumentView => ({
  source: null,
  data: fixture.protoapi.document,
  diagnostics: [],
  parserResult: { data: fixture.protoapi.document, diagnostics: [] },
  getRangeForJsonPath(path: JsonPath, closest?: boolean): Range | undefined {
    const span = entry(fixture, path, closest === true)
    return span === undefined
      ? undefined
      : {
          start: { line: span.start.line, character: span.start.column },
          end: { line: span.end.line, character: span.end.column },
        }
  },
  trapAccess: <T extends object>(obj: T): T => obj,
})

const isFileRoot = (path: JsonPath): boolean => path.length === 2 && path[0] === "files"

/** A result located as buf records annotations (1-based, end exclusive), or undefined outside the source map. */
const locate = (fixture: Fixture, code: string, result: FunctionResult): Expected | undefined => {
  const path = result.path ?? []
  const span = entry(fixture, path, true)
  if (span === undefined) return undefined
  if (isFileRoot(path))
    return { code, file: span.file, startLine: null, startColumn: null, endLine: null, endColumn: null }
  return {
    code,
    file: span.file,
    startLine: span.start.line + 1,
    startColumn: span.start.column + 1,
    endLine: span.end.line + 1,
    endColumn: span.end.column + 1,
  }
}

const under = (file: string, paths: readonly string[]): boolean =>
  paths.some((path) => file === path || file.startsWith(`${path}/`))

const isPrefix = (prefix: JsonPath, path: JsonPath): boolean =>
  prefix.length <= path.length && prefix.every((segment, i) => segment === path[i])

const suppressed = (fixture: Fixture, code: string, path: JsonPath, file: string): boolean =>
  under(file, fixture.ruleset.ignore) ||
  under(file, fixture.ruleset.ignoreOnly[code] ?? []) ||
  fixture.protoapi.directives.some((d) => d.rules.includes(code) && isPrefix(d.path.map(String), path.map(String)))

interface Outcome {
  readonly actual: Expected[]
  readonly messages: string[]
}

const run = (fixture: Fixture): Outcome => {
  const actual: Expected[] = []
  const messages: string[] = []
  const document = view(fixture)
  for (const code of fixture.ruleset.rules) {
    const fn = BUF_LINT_RULES[code]?.function
    if (fn === null || fn === undefined) continue
    const options = { ...fixture.ruleset.options, files: fixture.protoapi.lintedFiles }
    const context = { document, path: [] } as unknown as FunctionContext
    const results = (fn(fixture.protoapi.document, options, context) ?? []) as FunctionResult[]
    for (const result of results) {
      const located = locate(fixture, code, result)
      if (located === undefined || !fixture.protoapi.ownFiles.includes(located.file)) continue
      if (suppressed(fixture, code, result.path ?? [], located.file)) continue
      actual.push(located)
      messages.push(`${code} ${result.message}`)
    }
  }
  return { actual, messages }
}

type Level = "line" | "column" | "span"

const key = (r: Expected, level: Level): string => {
  const parts = [r.code, r.file, r.startLine ?? "-"]
  if (level !== "line") parts.push(r.startColumn ?? "-")
  if (level === "span") parts.push(r.endLine ?? "-", r.endColumn ?? "-")
  return parts.join(":")
}

/** Expected keys not produced and produced keys not expected (multisets). */
const diff = (expected: readonly Expected[], actual: readonly Expected[], level: Level) => {
  const left = new Map<string, number>()
  for (const r of expected) left.set(key(r, level), (left.get(key(r, level)) ?? 0) + 1)
  const extra: string[] = []
  for (const r of actual) {
    const k = key(r, level)
    const count = left.get(k) ?? 0
    if (count > 0) left.set(k, count - 1)
    else extra.push(k)
  }
  const missing = [...left].flatMap(([k, count]) => Array.from({ length: count }, () => k))
  return { missing, extra, matched: expected.length - missing.length }
}

const all = fixtures()

/** Rules buf reports on the name token; ProtoAPI has no name spans, so the result starts at the declaration. */
const NAME_TOKEN = new Set([
  "ENUM_PASCAL_CASE",
  "MESSAGE_PASCAL_CASE",
  "SERVICE_PASCAL_CASE",
  "RPC_PASCAL_CASE",
  "SERVICE_SUFFIX",
  "FIELD_LOWER_SNAKE_CASE",
  "FIELD_NO_DESCRIPTOR",
  "FIELD_NOT_REQUIRED",
  "ONEOF_LOWER_SNAKE_CASE",
])

/** Name-token rules whose declaration starts at the name (enum values): only the end differs. */
const NAME_END = new Set(["ENUM_VALUE_UPPER_SNAKE_CASE", "ENUM_VALUE_PREFIX", "ENUM_ZERO_VALUE_SUFFIX"])

/** Differences at (rule, file, line) level, explained in the README (known deviations). */
const KNOWN_LINE_DIFFERENCES: Record<string, { missing: string[]; extra: string[] }> = {
  // the elements have a trailing comment only: ProtoAPI's description merges leading and trailing comments
  "buf/lint/comments": {
    missing: [
      "COMMENT_ENUM_VALUE:a.proto:105",
      "COMMENT_ENUM_VALUE:a.proto:106",
      "COMMENT_ENUM_VALUE:a.proto:112",
      "COMMENT_ENUM_VALUE:a.proto:113",
      "COMMENT_FIELD:a.proto:116",
      "COMMENT_ONEOF:a.proto:117",
      "COMMENT_FIELD:a.proto:118",
      "COMMENT_FIELD:a.proto:121",
      "COMMENT_ONEOF:a.proto:122",
      "COMMENT_FIELD:a.proto:123",
      "COMMENT_ENUM:a.proto:126",
      "COMMENT_ENUM_VALUE:a.proto:127",
      "COMMENT_ENUM_VALUE:a.proto:128",
      "COMMENT_FIELD:a.proto:130",
      "COMMENT_ONEOF:a.proto:131",
      "COMMENT_FIELD:a.proto:132",
      "COMMENT_RPC:a.proto:138",
    ],
    extra: [],
  },
  // `option java_multiple_files = false;` is not recorded by ProtoAPI (a default value), so it reads as absent
  "buf/lint/package_same_option_value": {
    missing: ["PACKAGE_SAME_JAVA_MULTIPLE_FILES:b.proto:6"],
    extra: ["PACKAGE_SAME_JAVA_MULTIPLE_FILES:b.proto:-"],
  },
}

const ruleOf = (k: string): string => k.slice(0, k.indexOf(":"))

describe.skipIf(all.length === 0)("buf lint testdata", () => {
  it("reports buf's annotations at buf's lines, and at buf's columns except on name tokens", () => {
    const totals = { fixtures: all.length, expected: 0, line: 0, column: 0, span: 0, extra: 0 }
    const report: string[] = []
    const lineDiffs: Record<string, { missing: string[]; extra: string[] }> = {}
    const columnRules = new Set<string>()
    const spanRules = new Set<string>()
    for (const fixture of all) {
      const { actual } = run(fixture)
      const expected = fixture.expect.results
      const line = diff(expected, actual, "line")
      const column = diff(expected, actual, "column")
      const span = diff(expected, actual, "span")
      totals.expected += expected.length
      totals.line += line.matched
      totals.column += column.matched
      totals.span += span.matched
      totals.extra += line.extra.length
      if (line.missing.length + line.extra.length > 0)
        lineDiffs[fixture.id] = { missing: line.missing, extra: line.extra }
      const lineMissing = new Set(line.missing)
      for (const k of column.missing) if (!lineMissing.has(k.slice(0, k.lastIndexOf(":")))) columnRules.add(ruleOf(k))
      for (const k of span.missing) if (!lineMissing.has(k.split(":").slice(0, 3).join(":"))) spanRules.add(ruleOf(k))
      report.push(
        `${fixture.id}: ${expected.length} expected, line ${line.matched}, column ${column.matched}, span ${span.matched}, extra ${line.extra.length}`,
      )
    }
    if (process.env["FAST_LINT_REPORT"] === "1") console.log([...report, JSON.stringify(totals)].join("\n"))
    expect(lineDiffs).toEqual(KNOWN_LINE_DIFFERENCES)
    expect([...columnRules].filter((rule) => !NAME_TOKEN.has(rule))).toEqual([])
    expect([...spanRules].filter((rule) => !NAME_TOKEN.has(rule) && !NAME_END.has(rule))).toEqual([])
    expect(totals).toEqual({ fixtures: 57, expected: 573, line: 555, column: 311, span: 260, extra: 1 })
  })
})
