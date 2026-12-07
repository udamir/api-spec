import { describe, expect, it } from "vite-plus/test"
import { ARAZZO } from "../../../../src/rules/assert/redocly/positions-arazzo.ts"

describe("Arazzo type positions", () => {
  it("tell source descriptions and criterion types apart by value", () => {
    expect(ARAZZO["OpenAPISourceDescription"]?.accepts?.({ type: "openapi" })).toBe(true)
    expect(ARAZZO["ArazzoSourceDescription"]?.accepts?.("text")).toBe(true)
    expect(ARAZZO["JSONPathCriterion"]?.accepts?.("jsonpath")).toBe(false)
    expect(ARAZZO["XPathExpression"]?.accepts?.({ type: "xpath" })).toBe(true)
  })
})
