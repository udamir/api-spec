import { describe, expect, it, vi } from "vite-plus/test"

const fresh = async () => {
  vi.resetModules()
  return import("../../../../src/native/graphql/sdl/modules.ts")
}

describe("GraphQL modules", () => {
  it("refuse to run before they are loaded", async () => {
    const { MODULES } = await fresh()
    expect(() => MODULES.parse("type Query { a: Int }")).toThrow("ran before their modules were loaded")
  })

  it("load once, shared by every caller, then parse, validate and print synchronously", async () => {
    const { loadModules, MODULES } = await fresh()
    const first = loadModules()
    expect(loadModules()).toBe(first)
    await first
    expect(loadModules()).toBeUndefined()
    expect(MODULES.validate(MODULES.parse("type Query { a: Int }"))).toEqual([])
    expect(MODULES.validate(MODULES.parse("type Query { a: B }")).map((problem) => problem.message)).toEqual([
      'Unknown type "B".',
    ])
    expect(MODULES.validate(MODULES.parse("type Mutation { a: Int }")).map((problem) => problem.message)).toEqual([
      "Query root type must be provided.",
    ])
    expect(MODULES.printSchema({ graphapi: "1.0", queries: { a: { type: "Int" } } })).toBe("type Query {\n  a: Int\n}")
  })
})
