import { describe, expect, it } from "vite-plus/test"
import { versionsText } from "../../../src/rules/catalog/versions-text.ts"

describe("versionsText", () => {
  it("writes versions as the documentation does", () => {
    expect(versionsText(["oas2", "oas3_1", "async3", "arazzo1", "proto"])).toBe(
      "OpenAPI 2.0, 3.1; AsyncAPI 3.x; Arazzo 1.0 and 1.1; Protocol Buffers",
    )
    expect(versionsText(["graphapi", "oas3_0", "oas3_2", "async2"])).toBe(
      "OpenAPI 3.0, 3.2; AsyncAPI 2.x; GraphQL schemas",
    )
    expect(versionsText([])).toBe("")
  })
})
