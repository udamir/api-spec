import { describe, expect, it } from "vite-plus/test"
import { checkEngine, ENGINES, isEngine } from "./engine-choice.ts"
import { createLinter } from "./lint.ts"

describe("engine", () => {
  it("lists the engines", () => {
    expect(ENGINES).toEqual(["model", "tree", "auto", "fallback"])
    expect(isEngine("tree")).toBe(true)
    expect(isEngine("fast")).toBe(false)
  })

  it("rejects an unknown engine", () => {
    expect(() => checkEngine(undefined)).not.toThrow()
    expect(() => createLinter({ engine: "tree" })).not.toThrow()
    // @ts-expect-error -- a JavaScript caller can pass anything
    expect(() => createLinter({ engine: "fast" })).toThrow('Unknown engine "fast" (model, tree, auto, fallback)')
  })

  it("lints with the native rules on the tree engine", async () => {
    const text = "openapi: 3.0.3\ninfo: { title: t, version: '1' }\npaths: { /a: { get: { responses: {} } } }\n"
    const model = await createLinter({ discover: false }).lint({ text, source: "a.yaml" })
    const tree = await createLinter({ discover: false, engine: "tree" }).lint({ text, source: "a.yaml" })
    expect(tree).toEqual(model)
    expect(model.length).toBeGreaterThan(0)
  })
})
