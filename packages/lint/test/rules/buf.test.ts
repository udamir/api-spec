// buf lint's own expectations through `aspec:protoapi` and the engine: the fixtures converted from buf v1.75.0's
// lint tests (packages/functions/test/proto/fixtures/buf, scripts/convert/functions-buf-lint.ts) run with the ruleset
// configured by each test's buf.yaml (`protoapiRulesetFor`), the module's own files as `files`, the adapters' comment
// directives and own files; results are compared with buf's annotations by rule ID (the rule's alias), file and line;
// then column; then the whole span.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { codePointCompare, escapePointerToken } from "../../src/core/index.ts"
import type { JsonPath, LintResult, Location, ParsedDocument, SuppressionDirective } from "../../src/core/index.ts"
import { lint } from "../../src/engine/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import type { BufLintConfig as AdaptersBufLintConfig } from "../../src/parse/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { type BufLintConfig, protoapiRulesetFor } from "../../src/rules/index.ts"

/** The adapters' `BufLintConfig` is accepted as this package's (and the other way round): the same shape. */
export const fromAdapters = (config: AdaptersBufLintConfig): BufLintConfig => config
export const toAdapters = (config: BufLintConfig): AdaptersBufLintConfig => config

const FIXTURES = join(import.meta.dirname, "proto/fixtures/buf")

interface Span {
  readonly file: string
  readonly start: { readonly line: number; readonly column: number }
  readonly end: { readonly line: number; readonly column: number }
}

interface Annotation {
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
    readonly buf: BufLintConfig | null
    readonly rules: readonly string[]
    readonly options: Readonly<Record<string, unknown>>
  }
  readonly protoapi: {
    readonly document: unknown
    readonly sourceMap: Readonly<Record<string, Span>>
    readonly ownFiles: readonly string[]
    readonly lintedFiles: readonly string[]
    readonly directives: readonly SuppressionDirective[]
  }
  readonly expect: { readonly results: readonly Annotation[] }
}

const fixtures = (): Fixture[] =>
  existsSync(FIXTURES)
    ? readdirSync(FIXTURES)
        .filter((file) => file.endsWith(".json"))
        .sort()
        .map((file) => JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as Fixture)
    : []

const pointer = (path: JsonPath): string => `#${path.map((s) => `/${escapePointerToken(String(s))}`).join("")}`

/** The ProtoAPI module of a fixture as the adapters give it: source map locations, own files, directives. */
const moduleDocument = (fixture: Fixture): ParsedDocument => {
  const { document, sourceMap, ownFiles, directives } = fixture.protoapi
  const locate = (path: JsonPath, closest: boolean): Location | undefined => {
    for (let length = path.length; length > 0; length--) {
      const span = sourceMap[pointer(path.slice(0, length))]
      if (span !== undefined) {
        return {
          source: span.file,
          range: {
            start: { line: span.start.line, character: span.start.column },
            end: { line: span.end.line, character: span.end.column },
          },
        }
      }
      if (!closest) return undefined
    }
    return undefined
  }
  return {
    source: null,
    data: document,
    diagnostics: [],
    index: { hasRefs: true },
    locate,
    directives,
    isOwnSource: (source) => typeof source === "string" && ownFiles.includes(source),
  }
}

const refuse = (uri: string): Promise<string> => Promise.reject(new Error(`no file ${uri}`))

/** One result as buf records annotations: 1-based, end exclusive; file annotations have no position. */
const annotation = (result: LintResult, aliases: ReadonlyMap<string, string>): Annotation => {
  const code = aliases.get(result.code) ?? result.code
  const file = result.source ?? ""
  if (result.path.length === 2 && result.path[0] === "files") {
    return { code, file, startLine: null, startColumn: null, endLine: null, endColumn: null }
  }
  const { start, end } = result.range
  return {
    code,
    file,
    startLine: start.line + 1,
    startColumn: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
  }
}

const run = async (fixture: Fixture): Promise<Annotation[]> => {
  const ruleset = protoapiRulesetFor(fixture.ruleset.buf ?? undefined, { files: fixture.protoapi.lintedFiles })
  const aliases = new Map(Object.values(ruleset.rules).map((rule) => [rule.name, rule.aliases?.[0] ?? rule.name]))
  const bundled = await bundle(moduleDocument(fixture), {
    readFile: refuse,
    parse: () => {
      throw new Error("no parse")
    },
  })
  // `auto` runs the buf rules on the model route (their functions)
  const results = await lint(bundled, ruleset)
  // the engine differential: the tree ports give the functions' results
  expect(await lint(bundled, ruleset, { engine: "tree" })).toEqual(results)
  return results.map((result) => annotation(result, aliases))
}

type Level = "line" | "column" | "span"

const key = (r: Annotation, level: Level): string => {
  const parts = [r.code, r.file, r.startLine ?? "-"]
  if (level !== "line") parts.push(r.startColumn ?? "-")
  if (level === "span") parts.push(r.endLine ?? "-", r.endColumn ?? "-")
  return parts.join(":")
}

/** Expected keys not produced and produced keys not expected (multisets). */
const diff = (expected: readonly Annotation[], actual: readonly Annotation[], level: Level) => {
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

/** Differences at (rule, file, line) level: the functions' known deviations (functions README, "buf lint functions"). */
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

const all = fixtures()

describe.skipIf(all.length === 0)("buf lint testdata through aspec:protoapi", () => {
  it("enables the rules and options the converter derived from each buf.yaml", () => {
    for (const fixture of all) {
      const ruleset = protoapiRulesetFor(fixture.ruleset.buf ?? undefined)
      const enabled = Object.values(ruleset.rules).filter((rule) => rule.enabled === true)
      const ids = enabled.map((rule) => rule.aliases?.[0] ?? rule.name).sort(codePointCompare)
      expect({ id: fixture.id, rules: ids }).toEqual({
        id: fixture.id,
        rules: fixture.ruleset.rules.filter((id) => id !== "PROTOVALIDATE"),
      })
      const options = enabled.map((rule) => (rule.type === "native" ? rule.options : undefined))
      for (const option of options) expect(option).toEqual(fixture.ruleset.options)
    }
  })

  it("reports buf's annotations at buf's lines, and at buf's columns except on name tokens", async () => {
    const totals = { fixtures: all.length, expected: 0, line: 0, column: 0, span: 0, extra: 0 }
    const lineDiffs: Record<string, { missing: string[]; extra: string[] }> = {}
    const columnRules = new Set<string>()
    const spanRules = new Set<string>()
    for (const fixture of all) {
      const actual = await run(fixture)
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
    }
    console.log(`buf: ${JSON.stringify(totals)}`)
    expect(lineDiffs).toEqual(KNOWN_LINE_DIFFERENCES)
    expect([...columnRules].filter((rule) => !NAME_TOKEN.has(rule))).toEqual([])
    expect([...spanRules].filter((rule) => !NAME_TOKEN.has(rule) && !NAME_END.has(rule))).toEqual([])
    expect(totals).toEqual({ fixtures: 57, expected: 573, line: 555, column: 311, span: 260, extra: 1 })
  })
})
