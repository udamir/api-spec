import { describe, expect, it } from "vite-plus/test"
import { lintIgnoreDirectives, parseText } from "../../src/linter/inline-ignore.ts"

describe("x-lint-ignore", () => {
  it("directives at each object that has the member, cascading", () => {
    const data = {
      "x-lint-ignore": "info-contact",
      paths: { "/a": { get: { "x-lint-ignore": ["operation-tags", 1, ""] } } },
      list: [{ "x-lint-ignore": [] }],
    }
    expect(lintIgnoreDirectives(data)).toEqual([
      { path: [], rules: ["info-contact"], cascade: true },
      { path: ["paths", "/a", "get"], rules: ["operation-tags"], cascade: true },
    ])
    const shared = { "x-lint-ignore": "x" }
    expect(lintIgnoreDirectives({ a: shared, b: shared })).toHaveLength(1)
  })

  it("parseText adds them only where the text has the member", () => {
    expect(parseText('{"openapi": "3.0.0"}', "a.json").directives).toBeUndefined()
    expect(parseText('{"x-lint-ignore-not": 1}', "a.json").directives).toBeUndefined()
    expect(parseText("x-lint-ignore: a\nopenapi: 3.0.0", "a.yaml").directives).toEqual([
      { path: [], rules: ["a"], cascade: true },
    ])
  })
})
