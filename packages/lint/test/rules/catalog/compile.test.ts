import type { Rule } from "../../../src/core/index.ts"
import { aas2, oas2, oas3, oas3_0, oas3_1, oas3_2 } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog, fixtureRulesets } from "../catalog-fixture.ts"
import { explicitSettings } from "../../../src/rules/catalog/cells.ts"
import { applyCompat } from "../../../src/rules/catalog/compat.ts"
import { compileCatalog } from "../../../src/rules/catalog/compile.ts"
import { presetSettings } from "../../../src/rules/catalog/presets.ts"
import { spectralImplementation } from "../../../src/rules/catalog/spectral.ts"
import type { CellSetting, ImplementationProvider } from "../../../src/rules/catalog/types.ts"

const catalog = fixtureCatalog()
const rulesets = fixtureRulesets()
const spectral = spectralImplementation(rulesets)
const compile = (settings: CellSetting[], implementations: ImplementationProvider[] = [spectral]) =>
  compileCatalog({ catalog, settings, implementations })
const explicit = (dialect: Parameters<typeof explicitSettings>[1], id: string, severity: unknown, layer = "file") =>
  explicitSettings(catalog, dialect, id, { severity, layer }) ?? []

describe("compileCatalog", () => {
  it("compiles a Spectral preset to today's Spectral rules, with the result code separate from the name", () => {
    const { ruleset, missing, notes } = compile(presetSettings(catalog, "spectral:oas"))
    expect(Object.keys(ruleset.rules)).toEqual(["tag-description", "path-params", "dup"])
    const tag = ruleset.rules["tag-description"]
    expect(tag).toMatchObject({ code: "tag-description", canonical: "tag-description", severity: 1, enabled: true })
    expect(tag?.formats).toBe(rulesets["spectral:oas"]?.rules["tag-description"]?.formats)
    expect(ruleset.rules["path-params"]).toMatchObject({ canonical: "path-params", severity: 0 })
    expect(ruleset.rules["dup"]).toMatchObject({ enabled: false, severity: 3, formats: [oas2, oas3_0] })
    // the minor formats follow their family format, so the model gets the kind tree of the detected minor version
    expect(ruleset.formats).toEqual([oas2, oas3, oas3_0, oas3_1, oas3_2])
    expect(ruleset.parserOptions).toEqual({ duplicateKeys: 0, incompatibleValues: 0 })
    expect(missing).toEqual([])
    expect(notes).toEqual([])
  })

  it("names further IR rules of one display id #2, #3 and restricts their formats to the cells' versions", () => {
    const settings = [
      ...explicit("spectral", "tag-description", "warn"),
      ...explicit("spectral", "tag-description", "error").filter(({ cell }) => cell.version === "oas3_1"),
    ]
    const { ruleset } = compile(settings)
    expect(Object.keys(ruleset.rules)).toEqual(["tag-description", "tag-description#2"])
    expect(ruleset.rules["tag-description"]?.formats).toEqual([oas2, oas3_0, oas3_2])
    expect(ruleset.rules["tag-description#2"]).toMatchObject({
      code: "tag-description",
      severity: 0,
      formats: [oas3_1],
    })
  })

  it("lists cells no implementation covers yet", () => {
    const { ruleset, missing } = compile(presetSettings(catalog, "redocly:recommended"))
    expect(ruleset.rules).toEqual({})
    expect(missing).toEqual([
      { rule: "tag-description", profile: "redocly", displayId: "tag-description", versions: ["oas2", "oas3_0"] },
    ])
  })

  it("compiles a Spectral composite alias once, noting a target whose different setting is not applied", () => {
    const same = compile(explicit("spectral", "path-params", "warn"))
    expect(Object.keys(same.ruleset.rules)).toEqual(["path-params"])
    expect(same.notes).toEqual([])
    const differing = [...explicit("spectral", "path-params", "warn")]
    const last = differing.at(-1)
    if (last !== undefined) differing.push({ ...last, setting: { ...last.setting, severity: 0 } })
    const { ruleset, notes } = compile(differing)
    expect(Object.keys(ruleset.rules)).toEqual(["path-params"])
    expect(notes).toEqual([
      '"path-params" also implements "no-identical-paths", whose different setting is not applied',
    ])
  })

  it("keeps a vendor rule's own id as its name under a compat mode, coded with the mode's display id", () => {
    const { settings } = applyCompat(catalog, presetSettings(catalog, "spectral:oas"), "vacuum")
    const { ruleset, notes } = compile(settings)
    // Spectral's `path-params` serves oas2 and oas3_0 with one rule; vacuum's `dup` covers oas3_0 only: no split
    expect(Object.keys(ruleset.rules)).toEqual(["tag-description", "path-params", "dup"])
    expect(ruleset.rules["path-params"]).toMatchObject({ code: "path-params", formats: [oas2, oas3_0] })
    expect(notes).toEqual([])
  })

  it("names pieces of a setting in another vendor's ids by the written id", () => {
    const { ruleset } = compile(explicit("native", "spectral-only", "warn"))
    expect(Object.keys(ruleset.rules)).toEqual(["spectral-only"])
    expect(ruleset.rules["spectral-only"]).toMatchObject({ code: "spectral-only", name: "spectral-only" })
  })

  it("compiles vendor-only cells only through their vendor's profile", () => {
    const redocly = compile(presetSettings(catalog, "redocly:recommended"), [native])
    expect(redocly.ruleset.rules["tag-description"]?.formats).toEqual([oas2, oas3_0])
    expect(redocly.ruleset.rules["tag-description"]?.locations).toEqual({
      missingMember: "member",
      keys: true,
      related: true,
    })
    const asSpectral = applyCompat(catalog, presetSettings(catalog, "redocly:recommended"), "spectral").settings
    const spectralRun = compile(asSpectral, [native])
    expect(Object.keys(spectralRun.ruleset.rules)).toEqual(["tag-description"])
    expect(spectralRun.missing).toEqual([])
    expect(spectralRun.ruleset.rules["tag-description"]?.locations).toBeUndefined()
    const forged = explicit("native", "tag-description", "warn").map(({ setting }) => ({
      cell: { rule: "tag-description", version: "oas3_0" as const, facet: "x-webhooks" },
      setting,
    }))
    expect(compile(forged, [native]).ruleset.rules).toEqual({})
  })

  it("reports vacuum's OpenAPI settings at the closest existing node, its other ones at the member", () => {
    const vacuumOrigin = explicit("native", "tag-description", "warn").map(({ cell, setting }) => ({
      cell,
      setting: { ...setting, origin: { vendor: "vacuum" as const, layer: "vacuum.yaml", alias: "tag-description" } },
    }))
    const oasOnly = compile(
      vacuumOrigin.filter(({ cell }) => cell.version.startsWith("oas")),
      [native],
    )
    expect(oasOnly.ruleset.rules["tag-description"]?.locations).toEqual({
      missingMember: "closest",
      keys: true,
      related: true,
    })
    const mixed = compile(vacuumOrigin, [native])
    expect(mixed.ruleset.rules["tag-description"]?.locations).toMatchObject({ missingMember: "member" })
  })

  it("gives a rule without formats the formats of its versions, and ignores cells of unknown rules", () => {
    const unknown = {
      cell: { rule: "nope", version: "oas2" as const, facet: null },
      setting: explicit("spectral", "dup", "warn")[0]!.setting,
    }
    const { ruleset } = compile([...explicit("spectral", "asyncapi-tag-description", "warn"), unknown])
    expect(ruleset.rules["asyncapi-tag-description"]?.formats).toEqual([aas2])
    const all = compile(explicit("native", "spectral-only", "warn"))
    expect(all.ruleset.rules["spectral-only"]).toMatchObject({ code: "spectral-only", formats: [oas2, oas3_0] })
    expect(all.ruleset.rules["spectral-only"]?.locations).toBeUndefined()
  })
})

const native: ImplementationProvider = ({ rule, versions }) =>
  rule.id === "tag-description" ? [{ rule: nativeRule, versions }] : []

const nativeRule: Rule = {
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
