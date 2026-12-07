import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog } from "../catalog-fixture.ts"
import { resolveRuleId } from "../../../src/rules/catalog/aliases.ts"
import { cellKey, explicitSettings, targetCells, targetSetting } from "../../../src/rules/catalog/cells.ts"

const catalog = fixtureCatalog()
const target = (dialect: Parameters<typeof resolveRuleId>[1], id: string, index = 0) => {
  const found = resolveRuleId(catalog, dialect, id)?.targets[index]
  if (found === undefined) throw new Error(`no target ${id}`)
  return found
}
const keys = (cells: { version: string; facet: string | null }[]) => cells.map((c) => `${c.version}/${c.facet ?? "-"}`)

describe("targetCells", () => {
  it("selects every version and facet of a canonical id, never a vendor-only facet", () => {
    expect(keys(targetCells(target("native", "tag-description")))).toEqual([
      "oas2/-",
      "oas3_0/-",
      "oas3_1/-",
      "oas3_2/-",
      "async2/-",
    ])
    expect(keys(targetCells(target("native", "path-params")))).toEqual([
      "oas2/undefined",
      "oas2/unused",
      "oas3_0/undefined",
      "oas3_0/unused",
    ])
  })

  it("selects an alias' versions and facets, and its vendor's vendor-only facets", () => {
    expect(keys(targetCells(target("redocly", "tag-description")))).toEqual([
      "oas2/-",
      "oas3_0/-",
      "async2/-",
      "oas3_0/x-webhooks",
    ])
    expect(keys(targetCells(target("redocly", "tag-description"), ["oas2"]))).toEqual(["oas2/-"])
    expect(keys(targetCells(target("spectral", "tag-description")))).not.toContain("oas3_0/x-webhooks")
    expect(keys(targetCells(target("spectral", "path-params", 1)))).toEqual(["oas2/equivalent", "oas3_0/equivalent"])
  })

  it("keys a cell by rule, version and facet", () => {
    expect(cellKey({ rule: "r", version: "oas2", facet: null })).not.toBe(
      cellKey({ rule: "r", version: "oas2", facet: "a" }),
    )
  })
})

describe("settings", () => {
  it("takes the profile and display id from the alias it was written as", () => {
    const input = { severity: "error", strength: "preset" as const, layer: "redocly.yaml" }
    expect(targetSetting(target("redocly", "tag-description"), input)).toEqual({
      enabled: true,
      severity: 0,
      options: {},
      profile: "redocly",
      displayId: "tag-description",
      strength: "preset",
      origin: { vendor: "redocly", layer: "redocly.yaml", alias: "tag-description" },
    })
    expect(targetSetting(target("vacuum", "owasp-rule"), input)).toMatchObject({
      profile: "native",
      displayId: "owasp-rule",
    })
    expect(targetSetting(target("native", "tag-description"), { ...input, severity: false })).toMatchObject({
      enabled: false,
      severity: -1,
      profile: "native",
      origin: { vendor: "aspec", alias: null },
    })
  })

  it("gives an explicit entry's settings to every cell its id selects", () => {
    const settings = explicitSettings(catalog, "spectral", "path-params", {
      severity: "warn",
      options: { x: 1 },
      layer: ".spectral.yaml",
    })
    expect(settings?.map(({ cell }) => `${cell.rule}@${cell.version}/${cell.facet}`)).toEqual([
      "path-params@oas2/undefined",
      "path-params@oas2/unused",
      "path-params@oas3_0/undefined",
      "path-params@oas3_0/unused",
      "no-identical-paths@oas2/equivalent",
      "no-identical-paths@oas3_0/equivalent",
    ])
    expect(settings?.[0]?.setting).toMatchObject({ strength: "explicit", options: { x: 1 }, displayId: "path-params" })
    expect(explicitSettings(catalog, "spectral", "my-custom-rule", { severity: "warn", layer: "x" })).toBeUndefined()
  })
})
