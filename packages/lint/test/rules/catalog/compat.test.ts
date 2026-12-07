import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog } from "../catalog-fixture.ts"
import { explicitSettings } from "../../../src/rules/catalog/cells.ts"
import { applyCompat } from "../../../src/rules/catalog/compat.ts"
import { presetSettings } from "../../../src/rules/catalog/presets.ts"
import { COMPAT_MODES, isCompatMode } from "../../../src/rules/catalog/profiles.ts"
import type { CellSetting } from "../../../src/rules/catalog/types.ts"

const catalog = fixtureCatalog()
const brief = (settings: readonly CellSetting[]) =>
  settings.map(
    ({ cell, setting }) => `${cell.rule}@${cell.version}/${cell.facet ?? "-"} ${setting.displayId} ${setting.profile}`,
  )

describe("applyCompat", () => {
  it("leaves settings alone with auto", () => {
    const settings = presetSettings(catalog, "redocly:recommended")
    expect(applyCompat(catalog, settings, "auto")).toEqual({ settings, notes: [] })
  })

  it("gives cells the vendor's profile and id where the rule has its alias, with a note for the others", () => {
    const settings = [
      ...presetSettings(catalog, "redocly:recommended"),
      ...(explicitSettings(catalog, "redocly", "redocly-only", { severity: "warn", layer: "redocly.yaml" }) ?? []),
    ]
    const { settings: out, notes } = applyCompat(catalog, settings, "spectral")
    expect(brief(out)).toEqual([
      "tag-description@oas2/- tag-description spectral",
      "tag-description@oas3_0/- tag-description spectral",
      "tag-description@oas3_0/x-webhooks tag-description spectral",
      "redocly-only@oas3_0/- redocly-only redocly",
    ])
    expect(notes).toEqual(['"redocly-only" has no spectral implementation and keeps its own profile'])
    const asyncapi =
      explicitSettings(catalog, "native", "tag-description", { severity: "warn", layer: "aspec-lint.yaml" }) ?? []
    expect(brief(applyCompat(catalog, asyncapi, "redocly").settings)).toContain(
      "tag-description@oas3_1/- tag-description native",
    )
    expect(brief(applyCompat(catalog, asyncapi, "spectral").settings)).toContain(
      "tag-description@async2/- asyncapi-tag-description spectral",
    )
  })

  it("matches faceted cells with the aliases of their facet", () => {
    const settings =
      explicitSettings(catalog, "native", "path-params", { severity: "warn", layer: "aspec-lint.yaml" }) ?? []
    expect(brief(applyCompat(catalog, settings, "spectral").settings)[0]).toBe(
      "path-params@oas2/undefined path-params spectral",
    )
    const other = settings.map(({ cell, setting }) => ({ cell: { ...cell, facet: "other" }, setting }))
    expect(applyCompat(catalog, other, "spectral").notes).toHaveLength(1)
  })

  it("only renames with vacuum, and only changes the profile with native", () => {
    const settings = presetSettings(catalog, "spectral:oas").filter(({ cell }) => cell.rule === "tag-description")
    expect(brief(applyCompat(catalog, settings, "vacuum").settings)).toEqual([
      "tag-description@oas2/- tag-description spectral",
      "tag-description@oas3_0/- tag-description spectral",
      "tag-description@oas3_1/- tag-description spectral",
      "tag-description@oas3_2/- tag-description spectral",
    ])
    const unknown = { cell: { rule: "nope", version: "oas2" as const, facet: null }, setting: settings[0]!.setting }
    const native = applyCompat(catalog, [...settings, unknown], "native")
    expect(native.settings.map(({ setting }) => setting.profile)).toEqual([
      "native",
      "native",
      "native",
      "native",
      "spectral",
    ])
    expect(native.notes).toEqual(['"nope" has no native implementation and keeps its own profile'])
  })

  it("renames a native setting per cell with vacuum, a Spectral one only where one vacuum id covers all its cells", () => {
    const native =
      explicitSettings(catalog, "native", "tag-description", { severity: "warn", layer: "aspec-lint.yaml" }) ?? []
    const unknown = { cell: { rule: "nope", version: "oas2" as const, facet: null }, setting: native[0]!.setting }
    expect(brief(applyCompat(catalog, [...native, unknown], "vacuum").settings)).toContain(
      "tag-description@oas3_0/- tag-description native",
    )
    const vacuumOnly = presetSettings(catalog, "spectral:oas").filter(
      ({ cell }) => cell.rule === "tag-description" && cell.version === "oas3_0",
    )
    expect(brief(applyCompat(catalog, vacuumOnly, "vacuum").settings)).toEqual([
      "tag-description@oas3_0/- tag-description spectral",
    ])
  })

  it("keeps settings already in the vendor's profile and ids", () => {
    const settings = presetSettings(catalog, "spectral:oas")
    expect(applyCompat(catalog, settings, "spectral")).toEqual({ settings, notes: [] })
    const redocly = presetSettings(catalog, "redocly:recommended")
    expect(applyCompat(catalog, redocly, "redocly").settings).toEqual(redocly)
  })

  it("keeps the setting of a cell whose new setting has no implementation", () => {
    const settings = presetSettings(catalog, "spectral:oas").filter(({ cell }) => cell.rule === "tag-description")
    const none = applyCompat(catalog, settings, "redocly", () => false)
    expect(none).toEqual({
      settings,
      notes: ['"tag-description" has no redocly implementation and keeps its own profile'],
    })
    const seen: string[] = []
    const some = applyCompat(catalog, settings, "redocly", ({ versions, setting }) => {
      seen.push(`${versions.join()} ${setting.profile}`)
      return versions.includes("oas2")
    })
    expect(brief(some.settings)).toEqual([
      "tag-description@oas2/- tag-description redocly",
      "tag-description@oas3_0/- tag-description spectral",
      "tag-description@oas3_1/- tag-description spectral",
      "tag-description@oas3_2/- tag-description spectral",
    ])
    expect(seen).toEqual(["oas2 redocly", "oas3_0 redocly"])
  })

  it("lists the compat modes", () => {
    expect(COMPAT_MODES).toEqual(["auto", "spectral", "redocly", "vacuum", "native"])
    expect(isCompatMode("vacuum")).toBe(true)
    expect(isCompatMode("buf")).toBe(false)
  })
})
