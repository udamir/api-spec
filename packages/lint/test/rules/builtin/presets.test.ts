import type { NativeRule } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog, fixtureRulesets } from "../catalog-fixture.ts"
import type { ImplementationProvider } from "../../../src/rules/catalog/types.ts"
import {
  compileSpectralPreset,
  linkSpectralPreset,
  readPresetsData,
  type PresetRow,
} from "../../../src/rules/builtin/presets.ts"
import type { BuiltinRuleset } from "../../../src/rules/builtin/types.ts"

const catalog = fixtureCatalog()

const baseOf = (rules = fixtureRulesets()["spectral:oas"]?.rules ?? {}): BuiltinRuleset => ({
  ...fixtureRulesets()["spectral:oas"]!,
  rules,
  name: "spectral:oas",
  documentationUrl: null,
  aliases: {},
})

const nativeRule: NativeRule = {
  type: "native",
  name: "native-tag-description",
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: null,
  on: ["Tag"],
  needs: "raw",
  options: {},
  families: null,
}

const native: ImplementationProvider = ({ rule, setting, versions }) =>
  rule.id === "tag-description" && setting.profile === "native" ? [{ rule: nativeRule, versions }] : []

const nativeDup: ImplementationProvider = ({ rule, setting, versions }) =>
  rule.id === "spectral-only" && setting.profile === "native" ? [{ rule: { ...nativeRule, name: "x" }, versions }] : []

describe("compileSpectralPreset", () => {
  it("compiles the preset onto its implementation, in the implementation's rule order", () => {
    const base = baseOf()
    const preset = compileSpectralPreset("spectral:oas", base, { catalog })
    expect(Object.keys(preset.rules)).toEqual(["tag-description", "path-params", "dup"])
    expect(preset.rules["dup"]).toEqual({
      ...base.rules["dup"],
      code: "dup",
      canonical: "spectral-only",
      enabled: false,
      severity: 3,
      formats: preset.rules["dup"]?.formats,
    })
    expect(preset.rules["tag-description"]).toMatchObject({ code: "tag-description", canonical: "tag-description" })
    expect(preset.notes).toBeUndefined()
    expect(preset.name).toBe("spectral:oas")
  })

  it("notes cells without an implementation", () => {
    const { "path-params": _left, ...rules } = baseOf().rules
    const preset = compileSpectralPreset("spectral:oas", baseOf(rules), { catalog })
    expect(Object.keys(preset.rules)).toEqual(["tag-description", "dup"])
    expect(preset.notes).toEqual([
      '"path-params" (path-params) has no spectral implementation for oas2, oas3_0 and is left out',
      '"path-params" (no-identical-paths) has no spectral implementation for oas2, oas3_0 and is left out',
    ])
  })

  it("takes the given implementations first under a compat mode, keeping Spectral's rules elsewhere", () => {
    const preset = compileSpectralPreset("spectral:oas", baseOf(), {
      catalog,
      compat: "native",
      implementations: [native],
    })
    expect(Object.keys(preset.rules)).toEqual(["tag-description", "path-params", "dup"])
    expect(preset.rules["tag-description"]).toMatchObject({ type: "native", code: "tag-description" })
    expect(preset.rules["tag-description"]?.locations).toEqual({ missingMember: "member", keys: true, related: true })
    expect(preset.notes).toEqual([
      '"path-params" has no native implementation and keeps its own profile',
      '"no-identical-paths" has no native implementation and keeps its own profile',
    ])
  })

  it("places rules its implementation does not have last", () => {
    const { dup: _dup, ...rules } = baseOf().rules
    const preset = compileSpectralPreset("spectral:oas", baseOf({ "path-params": rules["path-params"]!, ...rules }), {
      catalog,
      compat: "native",
      implementations: [nativeDup],
    })
    expect(Object.keys(preset.rules)).toEqual(["path-params", "tag-description", "dup"])
    expect(preset.rules["dup"]).toMatchObject({ type: "native", code: "dup", canonical: "spectral-only" })
  })
})

describe("linkSpectralPreset", () => {
  it("gives each row's implementation the row's ids, severity and enabled flag", () => {
    const base = baseOf()
    const rows: PresetRow[] = [{ name: "dup", code: "dup", canonical: "spectral-only", severity: 3, enabled: false }]
    const preset = linkSpectralPreset(base, rows)
    expect(preset.rules).toEqual({
      dup: { ...base.rules["dup"], code: "dup", canonical: "spectral-only", severity: 3, enabled: false },
    })
    expect(preset.formats).toBe(base.formats)
  })

  it("rejects a row without an implementation", () => {
    const row: PresetRow = { name: "toString", code: "x", canonical: "x", severity: 1, enabled: true }
    expect(() => linkSpectralPreset(baseOf(), [row])).toThrow(
      "spectral:oas has no rule toString (run scripts/catalog/generate.ts)",
    )
  })
})

describe("readPresetsData", () => {
  it("reads the generated rows and rejects anything else", () => {
    const rows = [{ name: "a", code: "a", canonical: "a", severity: -1, enabled: false }]
    const data = { presets: { "spectral:oas": rows, "spectral:asyncapi": [], "spectral:arazzo": [] } }
    expect(readPresetsData(data)).toEqual(data)
    expect(() =>
      readPresetsData({ presets: { ...data.presets, "spectral:oas": [{ ...rows[0], severity: 4 }] } }),
    ).toThrow("Invalid catalog data at /presets/spectral:oas/0/severity: expected a severity")
  })
})
