import { describe, expect, it } from "vite-plus/test"
import { text } from "../../src/report/text.ts"
import { CWD, MIXED } from "./cases.ts"

describe("text", () => {
  it("writes one line per result, continuation lines indented", () => {
    expect(text(MIXED, { cwd: CWD })).toBe(
      [
        "api/openapi.yaml:3:5 error tags Operation must have tags.",
        "api/openapi.yaml:10:3 warning contact Two",
        '  lines | <x> & "q"',
        "b.json:1:1 info other/schema 界 wide",
        "<input>:1:1 hint parser m",
        "",
      ].join("\n"),
    )
  })

  it("prints nothing for no results", () => {
    expect(text([], {})).toBe("")
  })
})
