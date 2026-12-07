import { describe, expect, it } from "vite-plus/test"
import { builtinRulesets, loadNativePreset, protoapiDefault } from "../../../src/rules/builtin/builtins.ts"
import { loadCatalog } from "../../../src/rules/catalog/load.ts"
import { loadNativeImplementations } from "../../../src/rules/builtin/native.ts"
import {
  compileNativePreset,
  DEFAULT_PRESET,
  isNativePresetName,
  NATIVE_PRESET_NAMES,
} from "../../../src/rules/builtin/native-presets.ts"

const catalog = await loadCatalog(["api"])
const implementations = await loadNativeImplementations()

const enabledCanonical = (rules: Readonly<Record<string, { canonical?: string; enabled?: boolean }>>) =>
  new Set(
    Object.values(rules)
      .filter((rule) => rule.enabled !== false)
      .map((rule) => rule.canonical),
  )

describe("native presets", () => {
  it("names aspec:recommended and aspec:all, the first the default, and graphql-eslint's schema presets", () => {
    expect(NATIVE_PRESET_NAMES).toEqual([
      "aspec:recommended",
      "aspec:all",
      "graphql-eslint:schema-recommended",
      "graphql-eslint:schema-all",
      "graphql-eslint:schema-relay",
    ])
    expect(isNativePresetName("graphql-eslint:flat/schema-all")).toBe(true)
    expect(isNativePresetName("graphql-eslint:operations-all")).toBe(false)
    expect(DEFAULT_PRESET).toBe("aspec:recommended")
    expect(isNativePresetName("aspec:all")).toBe(true)
    expect(isNativePresetName("aspec:protoapi")).toBe(false)
  })

  it("compiles every core rule, enabling the 105 rules of aspec:recommended (D-56)", () => {
    const preset = compileNativePreset("aspec:recommended", { catalog, implementations, builtins: builtinRulesets })
    expect(preset.name).toBe("aspec:recommended")
    expect(preset.notes).toBeUndefined()
    expect(enabledCanonical(preset.rules).size).toBe(105)
    const rules = Object.values(preset.rules)
    expect(new Set(rules.map((rule) => rule.canonical)).size).toBe(138)
    // an `extends` mode reads `recommended`
    expect(rules.every((rule) => rule.recommended === (rule.enabled !== false))).toBe(true)
    expect(preset.rules["operation-tags"]).toMatchObject({ code: "operation-tags", severity: 1, type: "native" })
    expect(preset.rules["no-identical-paths"]).toMatchObject({ severity: 0, enabled: true })
    const all = compileNativePreset("aspec:all", { catalog, implementations, builtins: builtinRulesets })
    expect(enabledCanonical(all.rules).size).toBe(138)
  })

  it("applies a compat mode, with notes for the rules it cannot change", () => {
    const preset = compileNativePreset("aspec:recommended", {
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
    const preset = compileNativePreset("aspec:recommended", { catalog, implementations: [], builtins: {} })
    expect(Object.keys(preset.rules)).toEqual([])
    expect(preset.notes?.[0]).toMatch(
      /^"info-contact" \(info-contact\) has no native implementation for oas2, .* and is left out$/,
    )
  })

  it("loads each preset once per compat mode", async () => {
    const first = loadNativePreset("aspec:recommended")
    expect(loadNativePreset("aspec:recommended", "auto")).toBe(first)
    expect(loadNativePreset("aspec:recommended", "vacuum")).not.toBe(first)
    expect(enabledCanonical((await first).rules).size).toBe(105)
  })

  it("describes aspec:protoapi's use of a protobuf rule", () => {
    expect(protoapiDefault("protoapi-field-lower-snake-case")).toEqual({
      preset: "aspec:protoapi",
      severities: [{ severity: "error", versions: ["proto"] }],
    })
    expect(protoapiDefault("protoapi-comment-enum")).toBeUndefined()
    expect(protoapiDefault("operation-tags")).toBeUndefined()
  })
})
