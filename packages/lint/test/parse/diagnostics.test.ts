import { describe, expect, it } from "vite-plus/test"
import { jsonMessage, parserResults, yamlMessage } from "../../src/parse/diagnostics.ts"
import type { ParserProblem } from "../../src/parse/diagnostics.ts"

const problem = (message: string, start: number, end: number): ParserProblem => ({
  message,
  severity: 0,
  path: [],
  start,
  end,
  range: { start: { line: 0, character: start }, end: { line: 0, character: end } },
})

describe("parser results", () => {
  it("words problems in lint's terms", () => {
    expect(jsonMessage("ValueExpected")).toBe("Invalid JSON: a value is expected")
    expect(jsonMessage("<unknown ParseErrorCode>")).toBe("Invalid JSON")
    expect(yamlMessage("a quoted scalar is not closed", true)).toBe("Invalid YAML: a quoted scalar is not closed")
    expect(yamlMessage("a tag the schema does not know", false)).toBe("A tag the schema does not know")
  })

  it("orders results by position, then end, then message, and names the source only when there is one", () => {
    const problems = [problem("b", 4, 5), problem("z", 1, 3), problem("a", 1, 3), problem("y", 1, 2)]
    expect(parserResults(problems, "/a.json").map((result) => result.message)).toEqual(["y", "a", "z", "b"])
    expect(parserResults(problems, null)[0]).toEqual({
      code: "parser",
      message: "y",
      path: [],
      severity: 0,
      range: { start: { line: 0, character: 1 }, end: { line: 0, character: 2 } },
    })
    expect(parserResults(problems, "/a.json")[0]?.source).toBe("/a.json")
  })
})
