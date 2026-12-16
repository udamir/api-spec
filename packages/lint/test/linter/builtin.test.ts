import type { Rule, Ruleset } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import {
  asLoaded,
  builtinRuleset,
  DEFAULT_RULESET,
  defaultRuleset,
  isBuiltinName,
  ruleInfos,
} from "../../src/linter/builtin.ts"
import { nativeRule } from "../engine/memory.ts"

describe("built-in rulesets", () => {
  it("rejects unknown names, prototype members included", async () => {
    expect(isBuiltinName("spectral:oas")).toBe(true)
    expect(isBuiltinName("aspec:protoapi")).toBe(true)
    expect(isBuiltinName("other:protoapi")).toBe(false)
    expect(isBuiltinName("./spectral:oas")).toBe(false)
    await expect(builtinRuleset("spectral:unknown")).rejects.toThrow("Unknown built-in ruleset spectral:unknown")
    await expect(builtinRuleset("toString")).rejects.toMatchObject({ code: "ruleset-not-found" })
  })

  it("lints every document with the native aspec:recommended, and takes the native presets by name", async () => {
    const { loadNativePreset } = await import("../../src/native/index.ts")
    expect(DEFAULT_RULESET).toBe("aspec:recommended")
    const recommended = await defaultRuleset()
    expect(recommended.rules["operation-summary"]?.code).toBe("operation-summary")
    expect(Object.keys(recommended.rules)).toEqual(Object.keys((await loadNativePreset("aspec:recommended")).rules))
    expect(Object.keys((await builtinRuleset("aspec:all")).rules)).toContain("operation-id-url-safe")
    await expect(builtinRuleset("aspec:protoapi")).rejects.toMatchObject({ code: "ruleset-not-found" })
  })
})

const rule = (name: string, extra: Partial<Rule>): Rule => nativeRule(name, ["Api"], extra)

describe("asLoaded, ruleInfos", () => {
  const ruleset: Ruleset = {
    rules: {
      a: rule("a", { description: "A", documentationUrl: "https://x/a" }),
      b: rule("b", { enabled: false }),
      c: rule("c", { severity: -1 }),
      "oas3-unused-component#2": rule("oas3-unused-component#2", { code: "oas3-unused-component" }),
    },
    formats: [],
    parserOptions: { duplicateKeys: 0 },
    locationOverrides: [],
  }

  it("wraps a compiled ruleset", () => {
    const loaded = asLoaded(ruleset)
    expect(loaded.forSource("/a.yaml")).toBe(ruleset)
    expect(loaded.files).toEqual([])
  })

  it("lists the rules with their state", () => {
    expect(ruleInfos(ruleset)).toEqual([
      { name: "a", description: "A", documentationUrl: "https://x/a", severity: 1, enabled: true },
      { name: "b", description: undefined, documentationUrl: undefined, severity: 1, enabled: false },
      { name: "c", description: undefined, documentationUrl: undefined, severity: -1, enabled: false },
      {
        name: "oas3-unused-component",
        description: undefined,
        documentationUrl: undefined,
        severity: 1,
        enabled: true,
      },
    ])
  })
})
