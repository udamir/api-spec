import { describe, expect, it } from "vite-plus/test"
import { isJsonSource, parseDocument } from "../../src/parse/index.ts"

describe("parseDocument", () => {
  it("reads a `.json` source as JSON, any other as YAML", () => {
    expect(isJsonSource("/a/api.json")).toBe(true)
    expect(isJsonSource("C:\\a\\API.JSON")).toBe(true)
    expect(isJsonSource("https://example.com/api.json?raw=1#/x")).toBe(true)
    expect(isJsonSource("https://example.com/api.yaml?as=.json")).toBe(false)
    expect(isJsonSource("/a/api.json.yaml")).toBe(false)
    expect(isJsonSource(null)).toBe(false)
    // a comma after the value: an error in JSON, a flow sequence in YAML
    expect(parseDocument("[1],", "/a.json").diagnostics).toHaveLength(1)
    expect(parseDocument("a: 1", "/a.json").diagnostics[0]?.message).toBe("Invalid JSON: an unexpected character")
    expect(parseDocument("a: 1", "/a.yaml").data).toEqual({ a: 1 })
    expect(parseDocument('{"a": 1}', null).data).toEqual({ a: 1 })
  })
})
