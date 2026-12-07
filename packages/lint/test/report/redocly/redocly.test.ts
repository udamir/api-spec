// The Redocly dialect on hand-written results (the byte parity with Redocly CLI itself is
// `test/redocly-results.corpus.test.ts`): every format, colours, the code frame's cuts and the problem shapes.

import { describe, expect, it } from "vite-plus/test"

import type { LintResult } from "../../../src/core/index.ts"

import { paletteOf } from "../../../src/report/redocly/colors.ts"
import { codeframe } from "../../../src/report/redocly/codeframe.ts"
import {
  formatRedocly,
  isRedoclyFormatName,
  lintSummary,
  REDOCLY_FORMAT_NAMES,
  redoclyTotals,
  validatedLine,
  validatingLine,
} from "../../../src/report/redocly/index.ts"
import { didYouMean } from "../../../src/report/redocly/machine.ts"
import { keyOrder } from "../../../src/report/redocly/order.ts"
import {
  bySeverity,
  isAbsoluteUrl,
  locsOf,
  nodeRelative,
  pointerOf,
  problemOf,
  refOf,
} from "../../../src/report/redocly/problem.ts"
import { xmlEscape } from "../../../src/report/redocly/xml.ts"

const range = (line: number, character: number, endLine: number, endCharacter: number) => ({
  start: { line, character },
  end: { line: endLine, character: endCharacter },
})

const locateApi = (source: string) =>
  source === "/w/api.yaml" ? { start: { line: 9, col: 9 }, end: { line: 9, col: 10 } } : undefined

const TEXT = ["openapi: 3.0.0", "info:", "  title: T", "  version: '1'", "paths: {}", ""].join("\n")

const RESULTS: LintResult[] = [
  {
    code: "info-license",
    message: "Info object should contain `license` field.",
    path: ["info", "license"],
    severity: 1,
    source: "/w/api.yaml",
    range: range(1, 0, 1, 4),
    onKey: true,
    documentationUrl: "https://redocly.com/docs/cli/rules/oas/info-license",
  },
  {
    code: "struct",
    message: "Property `titel` is not expected here.",
    path: ["info", "titel"],
    severity: 0,
    source: "/w/api.yaml",
    range: range(2, 2, 2, 7),
    suggest: ["title"],
    documentationUrl: "https://redocly.com/docs/cli/rules/common/struct",
    from: { source: "/w/root.yaml", path: ["x"], range: range(4, 2, 4, 6) },
  },
  {
    code: "rule/a&b",
    message: 'Say "hi" <now>\nand é',
    path: [],
    severity: 2,
    source: "/w/other.yaml",
    range: range(0, 0, 0, 0),
  },
]

const readSource = (source: string): string | undefined => (source === "/w/api.yaml" ? TEXT : undefined)

const OPTIONS = { cwd: "/w", version: "1.0.0", readSource }

describe("formatRedocly", () => {
  it("knows Redocly's format names", () => {
    expect(REDOCLY_FORMAT_NAMES.every(isRedoclyFormatName)).toBe(true)
    expect(isRedoclyFormatName("sarif")).toBe(false)
  })

  it("writes every format", () => {
    const outputs = Object.fromEntries(
      REDOCLY_FORMAT_NAMES.map((format) => [format, formatRedocly(RESULTS, format, OPTIONS).output]),
    )
    expect(outputs).toMatchSnapshot()
  })

  it("colours codeframe, stylish and summary", () => {
    for (const format of ["codeframe", "stylish", "summary"] as const)
      expect(formatRedocly(RESULTS, format, { ...OPTIONS, color: true }).output).toMatchSnapshot()
  })

  it("cuts at maxProblems and says how many are hidden", () => {
    const { output, hidden } = formatRedocly(RESULTS, "summary", { maxProblems: 1, totals: redoclyTotals(RESULTS, 2) })
    expect(output).toBe("error   struct: 1\n\n")
    expect(hidden).toBe("< ... 4 more problems hidden > increase with `--max-problems N`\n")
  })

  it("writes nothing but json and junit without problems", () => {
    expect(formatRedocly([], "codeframe")).toEqual({ output: "", hidden: "" })
    expect(formatRedocly([], "junit").output).toContain('tests="0"')
    expect(formatRedocly([], "json").output).toContain('"version": "2.0"')
    expect(formatRedocly([], "checkstyle", { totals: { errors: 0, warnings: 0, ignored: 1 } }).output).toContain(
      "<checkstyle",
    )
  })

  it("reads no source and keeps absolute sources without a working directory", () => {
    const loose: LintResult[] = [
      {
        code: "a",
        message: "m",
        path: ["x"],
        severity: 0,
        range: range(0, 0, 0, 1),
        from: { path: ["z"], range: range(0, 0, 0, 1) },
      },
      {
        code: "b",
        message: "m",
        path: ["y"],
        severity: 0,
        source: "/w/a.yaml",
        range: range(0, 0, 0, 1),
        from: { path: ["z"], range: range(0, 0, 0, 1) },
      },
      {
        code: "c",
        message: "m",
        path: ["y"],
        severity: 0,
        source: "/w/a.yaml",
        range: range(0, 0, 0, 1),
        from: { source: "https://x/r.yaml", path: ["z"], range: range(0, 0, 0, 1) },
      },
    ]
    expect(formatRedocly(loose, "codeframe").output).toMatchSnapshot()
    expect(formatRedocly(loose, "json").output).toMatchSnapshot()
    expect(formatRedocly(loose, "json", { cwd: "/w" }).output).toMatchSnapshot()
    expect(formatRedocly(loose.slice(1, 2), "markdown").output).toContain("Validation failed\nErrors: 1\n\n")
    expect(formatRedocly(RESULTS.slice(0, 1), "markdown").output).toContain("Validation successful\nWarnings: 1\n\n")
  })

  it("uses Redocly's positions when a locator gives them", () => {
    const output = formatRedocly(RESULTS, "stylish", { cwd: "/w", locate: locateApi }).output
    expect(output).toContain("9:9")
    expect(output).toContain("1:1")
  })
})

describe("problems", () => {
  it("prints sources and pointers as Redocly does", () => {
    expect(isAbsoluteUrl("https://x/a.yaml")).toBe(true)
    expect(isAbsoluteUrl("/a.yaml")).toBe(false)
    expect(nodeRelative("/a/b", "/a/c/d.yaml")).toBe("../c/d.yaml")
    expect(nodeRelative("/a/b/", "./c/../d.yaml")).toBe("d.yaml")
    expect(nodeRelative("/a", "/a")).toBe("")
    expect(refOf("/a/b.yaml", undefined)).toBe("/a/b.yaml")
    expect(refOf("https://x/a.yaml", "/a")).toBe("https://x/a.yaml")
    expect(pointerOf([])).toBe("#/")
    expect(pointerOf(["paths", "/a~b", 0])).toBe("#/paths/~1a~0b/0")
  })

  it("turns ranges into Redocly's positions", () => {
    expect(locsOf(range(3, 3, 3, 3), undefined)).toEqual({ start: { line: 1, col: 1 }, end: { line: 1, col: 1 } })
    expect(locsOf(range(0, 0, 2, 0), "ab\ncde\n")).toEqual({ start: { line: 1, col: 1 }, end: { line: 2, col: 5 } })
    expect(locsOf(range(0, 0, 9, 0), undefined).end).toEqual({ line: 9, col: 1 })
  })

  it("keeps a problem's members and Redocly's member order", () => {
    const [license, struct, other] = RESULTS.map((result) => problemOf(result, OPTIONS))
    expect(struct?.reference).toBeUndefined()
    expect(struct?.from?.ref).toBe("root.yaml")
    expect(other?.severity).toBe("warn")
    expect(
      bySeverity([license, struct].flatMap((item) => (item === undefined ? [] : [item]))).map((item) => item.ruleId),
    ).toEqual(["struct", "info-license"])
    const order = (ruleId: string, message: string) =>
      keyOrder({ ...problemOf({ ...RESULTS[0], code: ruleId, message } as LintResult, OPTIONS) }).join(",")
    expect(order("struct", "Property `a` is not expected here.")).toBe("message,suggest,from,location")
    expect(order("struct", "Expected type `X` (array) but got `object`")).toBe("message,from,suggest,location")
    expect(order("struct", "The `tags` list must have at least one entry.")).toBe("message,from,suggest,location")
    expect(order("struct", '`in` can be one of the following only: "a".')).toBe("location,message,from,suggest")
    expect(order("struct", "The field `a` must be present on this level.")).toBe("message,from,location,suggest")
    expect(order("no-invalid-schema-examples", "Example validation errored: x.")).toBe(
      "message,location,from,reference,suggest",
    )
    expect(order("no-invalid-schema-examples", "Example value must conform")).toBe(
      "message,location,from,suggest,reference",
    )
    expect(order("no-unresolved-refs", "Can't resolve $ref")).toBe("location,message,reference,suggest")
    expect(order("rule/x", "m")).toBe("message,location,forceSeverity,suggest,reference")
    expect(order("security-scopes-defined", 'The "a" scope is not defined in the "b" security scheme.')).toBe(
      "message,location,suggest,reference",
    )
    expect(order("security-scopes-defined", "other")).toBe("message,location,from,reference,suggest")
  })

  it("suggests as Redocly does", () => {
    expect(didYouMean([])).toBe("")
    expect(didYouMean(["a"])).toBe("Did you mean: a ?\n\n")
    expect(didYouMean(["a", "b", "c", "d", "e", "f"])).toBe("Did you mean:\n  - a\n  - b\n  - c\n  - d\n  - e\n\n")
  })

  it("escapes XML as Redocly does", () => {
    expect(xmlEscape(`<a & 'b' "c">\u0001é\u{1F600}`)).toBe(
      "&lt;a &amp; &apos;b&apos; &quot;c&quot;&gt;&#1;&#233;\u{1F600}",
    )
  })
})

describe("colours", () => {
  it("keeps empty texts and reopens nested closes", () => {
    const colors = paletteOf(true)
    expect(colors.red("")).toBe("")
    expect(colors.red(`a${colors.yellow("b")}c`)).toBe("\u001B[31ma\u001B[33mb\u001B[31mc\u001B[39m")
    expect(paletteOf(false).bgRed("x")).toBe("x")
  })
})

describe("codeframe", () => {
  const lines = Array.from({ length: 12 }, (_, index) => `${"  ".repeat(index % 3)}line ${String(index + 1)}`)
  const text = lines.join("\n")

  it("cuts a long span to its last line", () => {
    expect(codeframe(text, { line: 2, col: 3 }, { line: 9, col: 5 }, paletteOf(false))).toMatchSnapshot()
    expect(codeframe(text, { line: 2, col: 3 }, { line: 9, col: 5 }, paletteOf(true))).toMatchSnapshot()
  })

  it("cuts long lines and frames the first and last lines", () => {
    const long = `${"x".repeat(160)}\n\nshort`
    expect(codeframe(long, { line: 1, col: 1 }, { line: 1, col: 3 }, paletteOf(false))).toMatchSnapshot()
    expect(codeframe(long, { line: 3, col: 1 }, { line: 3, col: 6 }, paletteOf(true))).toMatchSnapshot()
    expect(codeframe("", { line: 1, col: 1 }, { line: 4, col: 1 }, paletteOf(false))).toMatchSnapshot()
    expect(codeframe("a", { line: 3, col: 1 }, { line: 3, col: 2 }, paletteOf(false))).toBe("1 | a\n3 |\n  | ^")
    expect(codeframe("a:\n    \n  b: 1", { line: 3, col: 3 }, { line: 3, col: 4 }, paletteOf(false))).toMatchSnapshot()
  })
})

describe("stderr lines", () => {
  it("writes the API lines and the totals", () => {
    expect(validatingLine({ path: "a.yaml", color: false })).toBe("validating a.yaml...\n")
    expect(validatingLine({ path: "a.yaml", color: false, alias: "main" })).toBe(
      "validating a.yaml using lint rules for api 'main'...\n",
    )
    expect(validatedLine({ path: "a.yaml", color: true }, "3ms")).toBe(
      "\u001B[90ma.yaml: validated in 3ms\n\n\u001B[39m",
    )
    expect(lintSummary({ errors: 1, warnings: 2, ignored: 1 }, 1, false)).toMatchSnapshot()
    expect(lintSummary({ errors: 2, warnings: 0, ignored: 0 }, 2, false)).toMatchSnapshot()
    expect(lintSummary({ errors: 0, warnings: 1, ignored: 2 }, 1, false)).toMatchSnapshot()
    expect(lintSummary({ errors: 0, warnings: 0, ignored: 0 }, 2, true)).toMatchSnapshot()
  })
})
