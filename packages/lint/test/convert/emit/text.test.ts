import { describe, expect, it } from "vite-plus/test"
import { configText } from "../../../src/convert/emit/text.ts"

describe("configText", () => {
  it("writes YAML with a header naming the files", () => {
    expect(configText({ extends: ["aspec:recommended"], rules: { a: "off" } }, ["x.yaml", "y.yaml"])).toBe(
      [
        "# Converted by aspec lint convert from x.yaml, y.yaml",
        "",
        "extends:",
        "  - aspec:recommended",
        "rules:",
        '  a: "off"',
        "",
      ].join("\n"),
    )
  })
})
