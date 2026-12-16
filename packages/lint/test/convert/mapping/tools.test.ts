import { describe, expect, it } from "vite-plus/test"
import { pathSegments } from "../../../src/convert/mapping/jsonpath.ts"
import { SHAPES, TOOL_OF_SHAPE, TOOLS, toolOfDialect, toolOfName } from "../../../src/convert/mapping/tools.ts"

describe("the tools' formats", () => {
  it("tell a tool by file name", () => {
    expect(toolOfName(".spectral.yaml")).toBe("spectral")
    expect(toolOfName("redocly.yml")).toBe("redocly")
    expect(toolOfName("eslint.config.mjs")).toBe("graphql-eslint")
    expect(toolOfName(".eslintrc")).toBe("graphql-eslint")
    expect(toolOfName("buf.yaml")).toBe("buf")
    expect(toolOfName("rules.yaml")).toBeUndefined()
    for (const name of ["spectral.json", ".spectral.cts", ".eslintrc.yml", "eslint.config.ts"])
      expect(toolOfName(name)).toBeDefined()
  })

  it("tell the tool that reads a dialect", () => {
    for (const tool of TOOLS) expect(toolOfDialect(tool)).toBe(tool)
    expect(toolOfDialect("vacuum")).toBe("spectral")
    expect(toolOfDialect("constructor")).toBeUndefined()
  })

  it("pair every tool with a shape and back", () => {
    for (const tool of TOOLS) expect(TOOL_OF_SHAPE[SHAPES[tool]]).toBe(tool)
  })

  it("read JSONPath expressions into segments", () => {
    expect(pathSegments("$.paths[*]..get~")).toEqual(["$", "paths", "*", "..", "get", "~"])
  })
})
