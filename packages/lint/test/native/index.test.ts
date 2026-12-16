import { describe, expect, it } from "vite-plus/test"
import { lint } from "../../src/index.ts"
import { loadNativePreset, loadNativeSelection, nativeRuleDocs, PRESET_NAMES } from "../../src/native/index.ts"

const OPENAPI = "openapi: 3.1.0\ninfo:\n  title: Pets\n  version: '1'\npaths: {}\n"

describe("the native catalog entry", () => {
  it("loads every preset by name and rejects unknown names", async () => {
    for (const name of PRESET_NAMES)
      expect(Object.keys((await loadNativePreset(`aspec:${name}`)).rules).length).toBeGreaterThan(0)
    await expect(loadNativePreset("aspec:none")).rejects.toThrow("Unknown built-in ruleset aspec:none")
  })

  it("loads a selection of rules by id, rejecting ids the catalog does not have", async () => {
    const ruleset = await loadNativeSelection(["operation-summary", "info-description"], "error")
    expect(Object.keys(ruleset.rules)).toEqual(["info-description", "info-description#2", "operation-summary"])
    expect(Object.values(ruleset.rules).map((rule) => rule.severity)).toEqual([0, 0, 0])
    await expect(loadNativeSelection(["b-nope", "operation-summary", "a-nope", "a-nope"])).rejects.toThrow(
      'Unknown native rules: "a-nope", "b-nope"',
    )
  })

  it("gives the rule pages of the catalog, one per id", async () => {
    const docs = await nativeRuleDocs()
    expect(docs.length).toBeGreaterThan(100)
    expect(new Set(docs.map((doc) => doc.id)).size).toBe(docs.length)
  })

  it("lints a minimal OpenAPI document with aspec:recommended", async () => {
    expect(
      (await lint({ text: OPENAPI, source: "api.yaml" }, { ruleset: "aspec:recommended" })).map(
        (result) => result.code,
      ),
    ).toEqual(["server-url-present", "info-description"])
  })
})
