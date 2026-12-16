import { describe, expect, it } from "vite-plus/test"
import type { NativeRule } from "../../../src/core/index.ts"
import {
  compilePreset,
  compileRules,
  compileSelection,
  presetOf,
  presetsOf,
  type PresetRule,
} from "../../../src/native/catalog/presets.ts"
import { buildCatalog } from "../../../src/native/catalog/registry.ts"
import { infoDescription, variant } from "../support/fixtures.ts"

const spec = variant({ id: "spec-rule", category: "spec", recommended: false })
const refs = variant({ id: "refs-rule", category: "refs", recommended: true })
const docs = variant({ id: "docs-rule", category: "docs", recommended: false })
const pack = variant({ id: "pack-rule", category: "security", pack: "security", recommended: true })
const catalog = buildCatalog([spec, refs, docs, pack, infoDescription])

const noLoad = (): undefined => undefined

const names = (preset: "spec" | "recommended" | "all" | "security") => Object.keys(compilePreset(catalog, preset).rules)

describe("presets", () => {
  it("names presets aspec:<preset>", () => {
    expect(presetOf("aspec:recommended")).toBe("recommended")
    expect(presetOf("aspec:other")).toBeUndefined()
    expect(presetOf("aspec-next:recommended")).toBeUndefined()
  })

  it("selects rules by category, recommendation and pack", () => {
    expect(presetsOf(spec)).toEqual(["spec", "all"])
    expect(presetsOf(refs)).toEqual(["spec", "recommended", "all"])
    expect(presetsOf(docs)).toEqual(["all"])
    expect(presetsOf(pack)).toEqual(["security"])
    expect(names("spec")).toEqual(["refs-rule", "spec-rule"])
    expect(names("recommended")).toEqual(["info-description-sample", "refs-rule"])
    expect(names("all")).toEqual(["docs-rule", "info-description-sample", "refs-rule", "spec-rule"])
    expect(names("security")).toEqual(["pack-rule"])
  })

  it("compiles rules to native IR rules that run their tree rule", () => {
    const ruleset = compilePreset(catalog, "all")
    const rule = ruleset.rules["spec-rule"] as NativeRule
    expect(rule).toMatchObject({
      type: "native",
      code: "spec-rule",
      severity: 0,
      route: "tree",
      options: { allowEmpty: false },
    })
    expect(rule.tree).toMatchObject({ id: "spec-rule", severity: "error", families: ["openapi", "asyncapi"] })
    expect((ruleset.rules["docs-rule"] as NativeRule).severity).toBe(1)
    expect(ruleset.formats.map((format) => format.displayName)).toContain("OpenAPI 3.x")
  })

  it("names further specs of an id <id>#2", () => {
    const two = buildCatalog([variant({ families: ["openapi"] }), variant({ families: ["asyncapi"] })])
    const rules = compilePreset(two, "all").rules
    expect(Object.keys(rules)).toEqual(["info-description-sample", "info-description-sample#2"])
    expect(rules["info-description-sample#2"]?.code).toBe("info-description-sample")
  })

  it("configures a rule's options", () => {
    const rule = compilePreset(catalog, "all").rules["docs-rule"] as PresetRule
    expect(rule.withOptions({ allowEmpty: true }).options).toEqual({ allowEmpty: true })
    expect(() => rule.withOptions({ other: 1 })).toThrow('"docs-rule" options: "other" is not an option of this rule')
  })

  it("passes a rule's load through to its IR rule, configured or not", () => {
    const rules = compilePreset(buildCatalog([variant({ load: noLoad })]), "all").rules
    const rule = rules["info-description-sample"] as PresetRule
    expect(rule).toHaveProperty("load", noLoad)
    expect(rule.withOptions({ allowEmpty: true })).toHaveProperty("load", noLoad)
    expect(compilePreset(catalog, "all").rules["docs-rule"]).not.toHaveProperty("load")
  })

  it("marks a rule that reports unresolved references", () => {
    const rules = compilePreset(buildCatalog([variant({ reportsUnresolvedReferences: true }), docs]), "all").rules
    expect(rules["info-description-sample"]).toHaveProperty("reportsUnresolvedReferences", true)
    expect(rules["docs-rule"]).not.toHaveProperty("reportsUnresolvedReferences")
  })

  it("compiles rules by id, at their severities or a given one", () => {
    expect(Object.keys(compileRules(catalog, ["docs-rule", "pack-rule", "nope"]))).toEqual(["docs-rule", "pack-rule"])
    const selection = compileSelection(catalog, ["docs-rule"], "error")
    const rule = selection.rules["docs-rule"] as PresetRule
    expect(rule.severity).toBe(0)
    expect(rule.tree).toMatchObject({ severity: "error" })
    expect(rule.withOptions({ allowEmpty: true }).severity).toBe(0)
    expect((compileSelection(catalog, ["docs-rule"]).rules["docs-rule"] as PresetRule).severity).toBe(1)
  })
})
