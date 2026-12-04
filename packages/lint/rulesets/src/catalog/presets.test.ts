import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog } from "../../test/catalog-fixture.ts"
import { loadCatalog } from "./load.ts"
import { presetSettings } from "./presets.ts"
import type { CellSetting } from "./types.ts"

const catalog = fixtureCatalog()

const brief = (settings: CellSetting[]) =>
  settings.map(
    ({ cell, setting }) =>
      `${setting.displayId}@${cell.version}${cell.facet === null ? "" : `/${cell.facet}`} ${setting.enabled ? "on" : "off"} ${setting.severity} ${setting.profile}`,
  )

describe("presetSettings", () => {
  it("copies a Spectral ruleset: Spectral ids, severities and profile; the mode decides enabled", () => {
    const recommended = brief(presetSettings(catalog, "spectral:oas"))
    expect(recommended).toEqual([
      "tag-description@oas2 on 1 spectral",
      "tag-description@oas3_0 on 1 spectral",
      "tag-description@oas3_1 on 1 spectral",
      "tag-description@oas3_2 on 1 spectral",
      "path-params@oas2/undefined on 0 spectral",
      "path-params@oas2/unused on 0 spectral",
      "path-params@oas3_0/undefined on 0 spectral",
      "path-params@oas3_0/unused on 0 spectral",
      "path-params@oas2/equivalent on 0 spectral",
      "path-params@oas3_0/equivalent on 0 spectral",
      "dup@oas2 off 3 spectral",
      "dup@oas3_0 off 3 spectral",
    ])
    expect(brief(presetSettings(catalog, "spectral:oas", "all")).filter((line) => line.includes(" off "))).toEqual([])
    expect(brief(presetSettings(catalog, "spectral:oas", "off")).filter((line) => line.includes(" on "))).toEqual([])
    expect(brief(presetSettings(catalog, "spectral:asyncapi"))).toEqual([
      "asyncapi-tag-description@async2 off 2 spectral",
    ])
    expect(presetSettings(catalog, "spectral:arazzo")).toEqual([])
  })

  it("copies a Redocly preset per version section, with Redocly's vendor-only cells", () => {
    expect(brief(presetSettings(catalog, "redocly:minimal"))).toEqual([
      "tag-description@oas2 off -1 redocly",
      "tag-description@async2 on 1 redocly",
    ])
    expect(brief(presetSettings(catalog, "redocly:recommended"))).toEqual([
      "tag-description@oas2 on 1 redocly",
      "tag-description@oas3_0 on 1 redocly",
      "tag-description@oas3_0/x-webhooks on 1 redocly",
    ])
    expect(presetSettings(catalog, "redocly:spec")).toEqual([])
  })

  it("copies vacuum's presets with vacuum's ids and the native profile", () => {
    expect(brief(presetSettings(catalog, "vacuum:oas"))).toEqual([
      "tag-description@oas3_0 on 3 native",
      "candidate@oas3_0 off 0 native",
    ])
    expect(brief(presetSettings(catalog, "vacuum:oas", "all"))).toContain("candidate@oas3_0 on 0 native")
    expect(brief(presetSettings(catalog, "vacuum:owasp"))).toEqual(["owasp-rule@oas3_0 on 1 native"])
    expect(brief(presetSettings(catalog, "vacuum:owasp", "off"))).toEqual(["owasp-rule@oas3_0 off 1 native"])
    expect(brief(presetSettings(catalog, "vacuum:all"))).toHaveLength(3)
    expect(presetSettings(catalog, "vacuum:asyncapi")).toEqual([])
  })

  it("selects native API rules by canonical id, without vendor-only cells, packs, candidates or protobuf rules", () => {
    const all = presetSettings(catalog, "fast-lint:all")
    expect(all.some(({ cell }) => cell.facet === "x-webhooks")).toBe(false)
    expect(new Set(all.map(({ cell }) => cell.rule))).toEqual(
      new Set(["tag-description", "path-params", "no-identical-paths", "spectral-only", "redocly-only"]),
    )
    expect(all.every(({ setting }) => setting.enabled && setting.profile === "native")).toBe(true)
    const recommended = brief(presetSettings(catalog, "fast-lint:recommended"))
    expect(recommended).toContain("tag-description@async2 on 1 native")
    expect(recommended).toContain("no-identical-paths@oas2/equivalent off 0 native")
    expect(recommended).toContain("spectral-only@oas2 off 3 native")
    expect(recommended).toContain("redocly-only@oas3_0 off 1 native")
  })

  it("sets in fast-lint:all the options a rule cannot run without (Redocly's all)", async () => {
    const real = await loadCatalog(["api"])
    const options = (name: string) =>
      presetSettings(real, name).find(({ cell }) => cell.rule === "response-mime-type")?.setting.options
    expect(options("fast-lint:all")).toEqual({ allowedValues: ["application/json"] })
    expect(options("fast-lint:recommended")).toEqual({})
  })

  it("rejects an unknown preset", () => {
    expect(() => presetSettings(catalog, "vacuum:graphql")).toThrow(
      'Unknown preset "vacuum:graphql" (known: spectral:oas,',
    )
    expect(() => presetSettings(catalog, "redocly")).toThrow("Unknown preset")
  })
})
