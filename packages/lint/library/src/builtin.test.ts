import type { ProtoDocument } from "@aspec/lint-adapters"
import type { Rule, Ruleset } from "@aspec/lint-core"
import { describe, expect, it } from "vite-plus/test"
import {
  asLoaded,
  builtinRuleset,
  builtinsFor,
  DEFAULT_RULESET,
  defaultRuleset,
  isBuiltinName,
  isLoaded,
  ownImportPaths,
  protoapiFor,
  ruleInfos,
  rulesetsModule,
} from "./builtin.ts"

describe("built-in rulesets", () => {
  it("imports @aspec/lint-rulesets once", async () => {
    expect(rulesetsModule()).toBe(rulesetsModule())
    expect(await builtinRuleset("spectral:oas")).toBe((await rulesetsModule()).builtinRulesets["spectral:oas"])
    expect(await builtinRuleset("fast-lint:all")).toBe(await builtinRuleset("aspec:all"))
  })

  it("rejects unknown names, prototype members included", async () => {
    expect(isBuiltinName("spectral:oas")).toBe(true)
    expect(isBuiltinName("aspec:protoapi")).toBe(true)
    expect(isBuiltinName("fast-lint:protoapi")).toBe(true)
    expect(isBuiltinName("./spectral:oas")).toBe(false)
    await expect(builtinRuleset("spectral:unknown")).rejects.toThrow("Unknown built-in ruleset spectral:unknown")
    await expect(builtinRuleset("toString")).rejects.toMatchObject({ code: "ruleset-not-found" })
  })

  it("lints every JSON and YAML document with aspec:recommended, a protobuf module with aspec:protoapi", async () => {
    const { protoapiRuleset, loadNativePreset } = await rulesetsModule()
    const recommended = await loadNativePreset("aspec:recommended")
    expect(DEFAULT_RULESET).toBe("aspec:recommended")
    for (const data of [
      { openapi: "3.1.0" },
      { asyncapi: "2.6.0" },
      { $schema: "http://json-schema.org/draft-07/schema#" },
      { arazzo: "1.0.0" },
      { arazzo: "1.1.0" },
      "text",
    ])
      expect(await defaultRuleset(data)).toBe(recommended)
    expect(await defaultRuleset({ protoapi: "0.1.0" })).toBe(protoapiRuleset)
    expect(await defaultRuleset("text", "spectral")).toBe(await loadNativePreset("aspec:recommended", "spectral"))
    expect(await builtinRuleset("aspec:all")).toBe(await loadNativePreset("aspec:all"))
  })

  it("compiles the built-in rulesets of a compat mode", async () => {
    const { builtinRulesets } = await rulesetsModule()
    expect(await builtinsFor()).toBe(builtinRulesets)
    expect(await builtinsFor("spectral")).toBe(builtinRulesets)
    const vacuum = await builtinRuleset("spectral:oas", "vacuum")
    expect(vacuum).toBe((await builtinsFor("vacuum"))["spectral:oas"])
    expect(vacuum.rules["oas3-valid-media-example"]?.code).toBe("oas3-valid-schema-example")
    expect(Object.keys(vacuum.rules).slice(0, 3)).toEqual(
      Object.keys(builtinRulesets["spectral:oas"]?.rules ?? {}).slice(0, 3),
    )
    await expect(builtinRuleset("spectral:unknown", "native")).rejects.toThrow("Unknown built-in ruleset")
  })

  it("configures protoapi from the module", async () => {
    const files = new Map([
      ["shop/v1/shop.proto", "/m/shop/v1/shop.proto"],
      ["dep/dep.proto", "/other/dep/dep.proto"],
    ])
    const document = {
      files,
      lint: { version: "v1", use: ["MINIMAL"], allowCommentIgnores: true },
      isOwnSource: (source: string) => source.startsWith("/m/"),
    } as unknown as ProtoDocument
    expect(ownImportPaths(document)).toEqual(["shop/v1/shop.proto"])
    const ruleset = await protoapiFor(document)
    const enabled = Object.values(ruleset.rules).filter((rule) => rule.enabled !== false)
    expect(enabled.length).toBeGreaterThan(0)
    expect(enabled.length).toBeLessThan(Object.keys(ruleset.rules).length)
  })
})

const rule = (name: string, extra: Partial<Rule>): Rule =>
  ({
    type: "spectral",
    name,
    description: null,
    message: null,
    severity: 1,
    recommended: true,
    formats: null,
    documentationUrl: null,
    given: [],
    // oxlint-disable-next-line unicorn/no-thenable -- the rule IR's `then`
    then: [],
    resolved: false,
    ...extra,
  }) as Rule

describe("asLoaded, isLoaded, ruleInfos", () => {
  const ruleset: Ruleset = {
    rules: {
      a: rule("a", { description: "A", documentationUrl: "https://x/a" }),
      b: rule("b", { enabled: false }),
      c: rule("c", { severity: -1 }),
      "oas3-unused-component#2": rule("oas3-unused-component#2", { code: "oas3-unused-component" }),
    },
    formats: [],
    parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
    locationOverrides: [],
  }

  it("wraps a compiled ruleset", () => {
    const loaded = asLoaded(ruleset)
    expect(isLoaded(loaded)).toBe(true)
    expect(isLoaded(ruleset)).toBe(false)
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
