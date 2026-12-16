import { describe, expect, it } from "vite-plus/test"
import { githubActions } from "../../src/report/github.ts"
import { CWD, MIXED, range, result } from "./cases.ts"

const unescape = (value: string): string =>
  value.replace(/%(25|0D|0A|3A|2C)/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))

/** Reads a workflow command back: its name, properties and message, unescaped as the runner does. */
const parseCommand = (line: string) => {
  const match = /^::(\w+) ?(.*?)::(.*)$/.exec(line)
  if (match === null) throw new Error(`not a workflow command: ${line}`)
  const properties = Object.fromEntries(
    (match[2] ?? "")
      .split(",")
      .filter((entry) => entry !== "")
      .map((entry) => {
        const at = entry.indexOf("=")
        return [entry.slice(0, at), unescape(entry.slice(at + 1))]
      }),
  )
  return { command: match[1], properties, message: unescape(match[3] ?? "") }
}

describe("github-actions", () => {
  it("writes a workflow command per result", () => {
    expect(githubActions(MIXED, { cwd: CWD })).toBe(
      [
        "::error file=api/openapi.yaml,line=3,col=5,endLine=3,endColumn=9,title=tags::Operation must have tags.",
        '::warning file=api/openapi.yaml,line=10,endLine=12,title=contact::Two%0Alines | <x> & "q"%0Ahttps://docs.example/contact',
        "::notice file=b.json,line=1,col=1,endLine=1,endColumn=1,title=other/schema::界 wide",
        "::notice title=parser::m",
        "",
      ].join("\n"),
    )
  })

  it("escapes data and properties so the runner reads the values back", () => {
    const tricky = result("a,b:c", "100% done\r\nnext:, line", 0, {
      source: "/work/dir,with:colon/%.yaml",
      range: range(0, 3, 0, 3),
    })
    const [line = ""] = githubActions([tricky], {
      cwd: CWD,
      rules: [{ name: "a,b:c", rulesetDocumentationUrl: "https://s" }],
    }).split("\n")
    expect(line.slice(2).includes("\n")).toBe(false)
    expect(parseCommand(line)).toEqual({
      command: "error",
      properties: { file: "dir,with:colon/%.yaml", line: "1", col: "4", endLine: "1", endColumn: "4", title: "a,b:c" },
      message: "100% done\r\nnext:, line\nhttps://s#a,b:c",
    })
  })

  it("writes nothing for no results", () => {
    expect(githubActions([], {})).toBe("")
  })
})
