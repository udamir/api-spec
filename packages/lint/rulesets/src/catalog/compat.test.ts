import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog } from "../../test/catalog-fixture.ts"
import { explicitSettings } from "./cells.ts"
import { applyCompat } from "./compat.ts"
import { presetSettings } from "./presets.ts"
import { COMPAT_MODES, isCompatMode } from "./profiles.ts"
import type { CellSetting } from "./types.ts"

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
      explicitSettings(catalog, "native", "tag-description", { severity: "warn", layer: "fast-lint.yaml" }) ?? []
    expect(brief(applyCompat(catalog, asyncapi, "redocly").settings)).toContain(
      "tag-description@oas3_1/- tag-description native",
    )
    expect(brief(applyCompat(catalog, asyncapi, "spectral").settings)).toContain(
      "tag-description@async2/- asyncapi-tag-description spectral",
    )
  })

  it("matches faceted cells with the aliases of their facet", () => {
    const settings =
      explicitSettings(catalog, "native", "path-params", { severity: "warn", layer: "fast-lint.yaml" }) ?? []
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

  it("lists the compat modes", () => {
    expect(COMPAT_MODES).toEqual(["auto", "spectral", "redocly", "vacuum", "native"])
    expect(isCompatMode("vacuum")).toBe(true)
    expect(isCompatMode("buf")).toBe(false)
  })
})
