// The default (correct) output: `junit` is valid XML whose values decode to the results, workflow commands and
// TeamCity messages escape every value, fast-lint's names, no stylish digit rewrite, markdown padded by column.

import { describe, expect, it } from "vite-plus/test"

import { itemAt, type LintResult } from "../../src/core/index.ts"

import { CASES, result } from "./cases.ts"
import { parseXml, type XmlElement } from "./xml.ts"
import { formatResults } from "../../src/report/index.ts"
import { stoplightExtname } from "../../src/report/paths.ts"
import { escapedPointer } from "../../src/report/pointer.ts"

const NASTY: readonly LintResult[] = [
  result({ source: `/r/a&b "c" <d> 'e'.yaml`, code: "x]]>y<z>&", message: "m ]]> n ]]> o ]]]]> p" }),
  result({ source: "/r/]]>.yaml", message: "tab\tnew\nline\r\nreturn\r end", path: ["a]]>b", "c&d"] }),
  result({
    source: "/r/ctl\u0001.yaml",
    message: "nul \u0000 bell \u0007 \uFFFE \uFFFF lone \uDC00 \uD83D ok \u{1F600}",
  }),
  result({ message: "", code: "", documentationUrl: "https://x.y/?a=1&b=]]>" }),
]

const ALL: readonly (readonly LintResult[])[] = [...Object.values(CASES), NASTY]

/** What XML can hold: characters outside XML 1.0's `Char` become U+FFFD. */
const representable = (text: string): string =>
  // oxlint-disable-next-line no-control-regex -- control characters are what is tested
  text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|\p{Cs}/gu, "\uFFFD")

const className = (source: string): string => {
  const extension = stoplightExtname(source)
  return extension !== "" && source.endsWith(extension) ? source.slice(0, -extension.length) : source
}

const children = (element: XmlElement, name: string): XmlElement[] => {
  for (const child of element.children) expect(child.name).toBe(name)
  return element.children
}

const checkCase = (testcase: XmlElement, expected: LintResult, source: string): void => {
  const path = escapedPointer(expected.path)
  expect(testcase.attributes["name"]).toBe(representable(`aspec.${expected.code}(${path})`))
  expect(testcase.attributes["classname"]).toBe(representable(className(source)))
  const failure = itemAt(children(testcase, "failure"), 0)
  expect(failure.attributes["message"]).toBe(representable(expected.message))
  const line = expected.range.start.line + 1
  const column = expected.range.start.character + 1
  const documentation = expected.documentationUrl ? `, ${expected.documentationUrl}` : ""
  const body = `line ${line}, col ${column}, ${expected.message} (${expected.code}) at path ${path}${documentation}`
  expect(failure.text).toBe(representable(body).replace(/\r\n?/g, "\n"))
}

const checkSuite = (suite: XmlElement, withSource: readonly LintResult[]): void => {
  expect(suite.attributes["package"]).toBe("aspec")
  const source = withSource.find((entry) => representable(entry.source ?? "") === suite.attributes["name"])?.source
  expect(source).toBeDefined()
  const expected = withSource.filter((entry) => entry.source === source)
  const cases = children(suite, "testcase")
  expect(cases).toHaveLength(expected.length)
  cases.forEach((testcase, i) => checkCase(testcase, itemAt(expected, i), source ?? ""))
}

describe("junit (default)", () => {
  it("is well-formed XML whose names, attributes and CDATA decode to the results", () => {
    for (const results of ALL) {
      const root = parseXml(formatResults(results, "junit", { failSeverity: 3 }))
      expect(root.name).toBe("testsuites")
      const withSource = results.filter((entry) => entry.source !== undefined)
      for (const suite of children(root, "testsuite")) checkSuite(suite, withSource)
    }
  })

  it("splits every ]]> and escapes sources and codes, unlike Spectral", () => {
    const valid = formatResults(NASTY, "junit", { failSeverity: 3 })
    const compat = formatResults(NASTY, "junit", { failSeverity: 3, spectralCompat: true })
    expect(valid).toContain("m ]]]]><![CDATA[> n ]]]]><![CDATA[> o")
    expect(compat).toContain("m ]]]]><![CDATA[> n ]]> o")
    expect(valid).toContain('name="/r/a&amp;b &quot;c&quot; &lt;d&gt; &apos;e&apos;.yaml"')
    expect(compat).toContain(`name="/r/a&b "c" <d> 'e'.yaml"`)
    expect(compat).toContain('package="org.spectral"')
    expect(() => parseXml(compat)).toThrow()
  })
})

/** `@actions/core`'s unescaping of a property or of the data. */
const unescapeCommand = (text: string): string =>
  text.replace(/%2C/g, ",").replace(/%3A/g, ":").replace(/%0A/g, "\n").replace(/%0D/g, "\r").replace(/%25/g, "%")

const parseCommand = (line: string): { readonly properties: Record<string, string>; readonly data: string } => {
  const match = /^::(\w+) ([^:]*)::(.*)$/su.exec(line)
  if (match === null) throw new Error(`not a workflow command: ${line}`)
  const properties: Record<string, string> = {}
  for (const pair of (match[2] ?? "").split(",")) {
    const at = pair.indexOf("=")
    properties[pair.slice(0, at)] = unescapeCommand(pair.slice(at + 1))
  }
  return { properties, data: unescapeCommand(match[3] ?? "") }
}

describe("github-actions (default)", () => {
  it("escapes %, CR and LF in the data, and , and : in properties, so every value round-trips", () => {
    for (const results of ALL) {
      const lines = results.length === 0 ? [] : formatResults(results, "github-actions", { cwd: "/r" }).split("\n")
      expect(lines).toHaveLength(results.length)
      lines.forEach((line, i) => {
        const expected = itemAt(results, i)
        const { properties, data } = parseCommand(line)
        expect(properties["title"]).toBe(expected.code)
        expect(data).toBe(expected.message)
      })
    }
  })

  it("escapes the documentation link as data", () => {
    const rules = [{ name: "r", documentationUrl: "https://x.y/100%" }]
    const [line] = formatResults([result({ code: "r", message: "a:b,c" })], "github-actions", { rules }).split("\n")
    expect(parseCommand(line ?? "").data).toBe("a:b,c\nDocumentation: https://x.y/100%")
    expect(formatResults([result({ code: "r" })], "github-actions", { rules, spectralCompat: true })).toContain(
      "%0ADocumentation: https://x.y/100%",
    )
  })
})

const TEAMCITY: Readonly<Record<string, string>> = { n: "\n", r: "\r", x: "\u0085", l: "\u2028", p: "\u2029" }

const unescapeTeamcity = (text: string): string =>
  text.replace(/\|(['|nrxlp[\]])/g, (_match, char: string) => TEAMCITY[char] ?? char)

describe("teamcity (default)", () => {
  it("escapes the file", () => {
    const source = "/r/it's [x] | y.yaml"
    const output = formatResults([result({ source })], "teamcity")
    const file = /file='((?:[^'|]|\|.)*)'/.exec(output)?.[1] ?? ""
    expect(unescapeTeamcity(file)).toBe(source)
    expect(formatResults([result({ source })], "teamcity", { spectralCompat: true })).toContain(`file='${source}'`)
  })
})

const widths = (text: string): string[] =>
  text.split("\n").map((line) =>
    line
      .split(" |")
      .map((cell) => cell.length)
      .join(),
  )

const language = (source: string, spectralCompat: boolean): unknown => {
  const log = JSON.parse(formatResults([result({ source })], "sarif", { spectralCompat })) as {
    runs: { artifacts: { sourceLanguage?: unknown }[] }[]
  }
  return log.runs[0]?.artifacts[0]?.sourceLanguage
}

describe("names, stylish, markdown, sarif (default)", () => {
  it("names fast-lint in html", () => {
    const page = formatResults([result()], "html")
    expect(page).toContain("<title>aspec Report</title>")
    expect(page).toContain("<h1>aspec Report</h1>")
    expect(page).not.toContain("Spectral")
    expect(formatResults([result()], "html", { spectralCompat: true })).toContain("<h1>Spectral Report</h1>")
  })

  it("does not rewrite digits in stylish", () => {
    const results = [result({ message: "digits 12  34 and 5 6", source: "/r/a.yaml" })]
    expect(formatResults(results, "stylish")).toContain("digits 12  34 and 5 6")
    expect(formatResults(results, "stylish", { spectralCompat: true })).toContain("digits 12:34 and 5 6")
  })

  it("pads markdown cells to their column", () => {
    const results = [result({ range: [0, 0, 0, 0], source: "/r/a.yaml" })]
    const valid = widths(formatResults(results, "markdown"))
    for (const line of valid) expect(line).toBe(itemAt(valid, 0))
    const compat = widths(formatResults(results, "markdown", { spectralCompat: true }))
    expect(compat.slice(1).every((line) => line === itemAt(compat, 0))).toBe(false)
  })

  it("gives an extension named like an Object.prototype member the unknown language in sarif", () => {
    expect(language("/r/a.__proto__", false)).toBe("unknown")
    expect(language("/r/a.constructor", false)).toBe("unknown")
    expect(language("/r/a.__proto__", true)).toEqual({})
    expect(language("/r/a.constructor", true)).toBeUndefined()
  })
})
