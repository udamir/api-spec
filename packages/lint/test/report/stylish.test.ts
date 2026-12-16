import { stripVTControlCharacters } from "node:util"
import { describe, expect, it } from "vite-plus/test"
import { stylish } from "../../src/report/stylish.ts"
import { CWD, MIXED, range, result } from "./cases.ts"

describe("stylish", () => {
  it("groups by source with aligned columns, a tool column and a summary", () => {
    expect(stylish(MIXED, { cwd: CWD })).toBe(
      [
        "api/openapi.yaml",
        "  3:5   error           tags     Operation must have tags.",
        "  10:3  warning         contact  Two",
        '                                 lines | <x> & "q"',
        "",
        "b.json",
        "  1:1   info     other  schema   界 wide",
        "",
        "<input>",
        "  1:1   hint            parser   m",
        "",
        "✖ 4 problems (1 error, 1 warning, 1 info, 1 hint)",
        "",
      ].join("\n"),
    )
  })

  it("has no tool column without tools, and aligns wide characters by display width", () => {
    const results = [
      result("界界", "a", 1, { source: "x.yaml" }),
      result("ab", "b", 1, { source: "x.yaml", range: range(0, 9) }),
    ]
    expect(stylish(results, {})).toBe(
      [
        "x.yaml",
        "  1:1   warning  界界  a",
        "  1:10  warning  ab    b",
        "",
        "✖ 2 problems (0 errors, 2 warnings, 0 infos, 0 hints)",
        "",
      ].join("\n"),
    )
  })

  it("prints nothing for no results and trims an empty message", () => {
    expect(stylish([], {})).toBe("")
    expect(stylish([result("r", "", 0)], {}).split("\n")[1]).toBe("  1:1  error  r")
  })

  it("colours only with the color option, and the colours carry no layout change", () => {
    const plain = stylish(MIXED, { cwd: CWD })
    const coloured = stylish(MIXED, { cwd: CWD, color: true })
    expect(plain).not.toContain("\u001b[")
    expect(coloured).toContain("\u001b[31merror\u001b[39m")
    expect(coloured).toContain("\u001b[4mapi/openapi.yaml\u001b[24m")
    expect(stripVTControlCharacters(coloured)).toBe(plain)
    expect(stylish(MIXED, { cwd: CWD, color: true })).toBe(coloured)
  })
})
