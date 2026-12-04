import { describe, expect, it } from "vite-plus/test"
import { builtinRulesets, loadNativePreset, protoapiDefault } from "./builtins.ts"
import { loadCatalog } from "./catalog/load.ts"
import { loadNativeImplementations } from "./native.ts"
import { compileNativePreset, DEFAULT_PRESET, isNativePresetName, NATIVE_PRESET_NAMES } from "./native-presets.ts"

const catalog = await loadCatalog(["api"])
const implementations = await loadNativeImplementations()

const enabledCanonical = (rules: Readonly<Record<string, { canonical?: string; enabled?: boolean }>>) =>
  new Set(
    Object.values(rules)
      .filter((rule) => rule.enabled !== false)
      .map((rule) => rule.canonical),
  )

describe("native presets", () => {
  it("names fast-lint:recommended and fast-lint:all, the first the default", () => {
    expect(NATIVE_PRESET_NAMES).toEqual(["fast-lint:recommended", "fast-lint:all"])
    expect(DEFAULT_PRESET).toBe("fast-lint:recommended")
    expect(isNativePresetName("fast-lint:all")).toBe(true)
    expect(isNativePresetName("fast-lint:protoapi")).toBe(false)
  })

  it("compiles every core rule, enabling the 105 rules of fast-lint:recommended (D-56)", () => {
    const preset = compileNativePreset("fast-lint:recommended", { catalog, implementations, builtins: builtinRulesets })
    expect(preset.name).toBe("fast-lint:recommended")
    expect(preset.notes).toBeUndefined()
    expect(enabledCanonical(preset.rules).size).toBe(105)
    const rules = Object.values(preset.rules)
    expect(new Set(rules.map((rule) => rule.canonical)).size).toBe(138)
    // an `extends` mode reads `recommended`
    expect(rules.every((rule) => rule.recommended === (rule.enabled !== false))).toBe(true)
    expect(preset.rules["operation-tags"]).toMatchObject({ code: "operation-tags", severity: 1, type: "native" })
    expect(preset.rules["no-identical-paths"]).toMatchObject({ severity: 0, enabled: true })
    const all = compileNativePreset("fast-lint:all", { catalog, implementations, builtins: builtinRulesets })
    expect(enabledCanonical(all.rules).size).toBe(138)
  })

  it("applies a compat mode, with notes for the rules it cannot change", () => {
    const preset = compileNativePreset("fast-lint:recommended", {
      catalog,
      implementations,
      builtins: builtinRulesets,
      compat: "redocly",
    })
    expect(preset.rules["operation-4xx-response"]?.code).toBe("operation-4xx-response")
    expect(preset.notes?.some((note) => note.endsWith("has no redocly implementation and keeps its own profile"))).toBe(
      true,
    )
    expect(new Set(preset.notes).size).toBe(preset.notes?.length)
  })

  it("leaves out the cells no implementation covers, with a note", () => {
    const preset = compileNativePreset("fast-lint:recommended", { catalog, implementations: [], builtins: {} })
    expect(Object.keys(preset.rules)).toEqual([])
    expect(preset.notes?.[0]).toMatch(
      /^"info-contact" \(info-contact\) has no native implementation for oas2, .* and is left out$/,
    )
  })

  it("loads each preset once per compat mode", async () => {
    const first = loadNativePreset("fast-lint:recommended")
    expect(loadNativePreset("fast-lint:recommended", "auto")).toBe(first)
    expect(loadNativePreset("fast-lint:recommended", "vacuum")).not.toBe(first)
    expect(enabledCanonical((await first).rules).size).toBe(105)
  })

  it("describes fast-lint:protoapi's use of a protobuf rule", () => {
    expect(protoapiDefault("protoapi-field-lower-snake-case")).toEqual({
      preset: "fast-lint:protoapi",
      severities: [{ severity: "error", versions: ["proto"] }],
    })
    expect(protoapiDefault("protoapi-comment-enum")).toBeUndefined()
    expect(protoapiDefault("operation-tags")).toBeUndefined()
  })
})
