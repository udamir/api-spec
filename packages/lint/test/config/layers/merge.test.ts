import { loadCatalog, type Catalog, type CellSetting, type Setting, type Version } from "../../../src/rules/index.ts"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import { isConflict, mergeViews, type NamedView } from "../../../src/config/layers/merge.ts"
import type { LayerView } from "../../../src/config/layers/types.ts"

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

interface Input {
  readonly id?: string
  readonly severity?: Setting["severity"]
  readonly enabled?: boolean
  readonly strength?: Setting["strength"]
  readonly profile?: Setting["profile"]
}

const setting = (layer: string, input: Input = {}): Setting => ({
  enabled: input.enabled ?? true,
  severity: input.severity ?? 1,
  options: {},
  profile: input.profile ?? "spectral",
  displayId: input.id ?? "x",
  strength: input.strength ?? "explicit",
  origin: { vendor: "spectral", layer, alias: input.id ?? "x" },
})

const view = (cells: readonly CellSetting[]): LayerView => ({
  key: "",
  cells,
  rules: {},
  custom: [],
  formats: [],
  locationOverrides: [],
})

const cell = (rule: string, version: Version = "oas3_1") => ({ rule, version, facet: null })

const named = (layer: string, rule: string, input: Input): NamedView => ({
  layer,
  view: view([{ cell: cell(rule), setting: setting(layer, input) }]),
})

const merge = (ordered: boolean, ...views: NamedView[]) => mergeViews({ catalog, views, ordered })

describe("mergeViews", () => {
  it("takes a cell one layer sets from it", () => {
    const [merged] = merge(false, named("a", "tag-description", { severity: 0 }))
    expect(merged?.decision).toBe("single")
    expect(merged?.winner.severity).toBe(0)
    expect(merged !== undefined && isConflict(merged)).toBe(false)
  })

  it("ranks explicit settings above presets, in either mode", () => {
    for (const ordered of [false, true]) {
      const [merged] = merge(
        ordered,
        named("a", "tag-description", { severity: 1, strength: "preset" }),
        named("b", "tag-description", { severity: 0, strength: "explicit" }),
      )
      expect(merged?.decision).toBe("explicit")
      expect(merged?.winner.origin.layer).toBe("b")
      expect(merged !== undefined && isConflict(merged)).toBe(true)
    }
  })

  it("runs the native rule once for vendor files that set a cell differently (D-55)", () => {
    const [merged] = merge(
      false,
      named("a", "tag-description", { severity: -1, id: "tag-description" }),
      named("b", "tag-description", { severity: 2, id: "tag-description", profile: "redocly" }),
      named("c", "tag-description", { severity: 0, id: "tag-description" }),
    )
    expect(merged?.decision).toBe("native")
    expect(merged?.winner).toMatchObject({
      enabled: true,
      severity: 0,
      profile: "native",
      displayId: "tag-description",
      origin: { vendor: "aspec", layer: "a + b + c", alias: null },
    })
  })

  it("runs the native rule switched off when every file switches it off, and for a rule that is not common", () => {
    const off = merge(
      false,
      named("a", "tag-description", { severity: -1 }),
      named("b", "tag-description", { enabled: false, severity: 1 }),
    )[0]
    expect(off?.winner).toMatchObject({ enabled: false, severity: 1, profile: "native" })
    const same = merge(false, named("a", "tag-description", {}), named("b", "tag-description", {}))[0]
    expect(same?.decision).toBe("native")
    const presets = merge(
      false,
      named("a", "tag-description", { severity: -1, strength: "preset" }),
      named("b", "tag-description", { severity: -1, strength: "preset" }),
    )[0]
    expect(presets?.winner).toMatchObject({ enabled: false, severity: -1, strength: "preset" })
  })

  it("takes either setting of a common rule set to the same effect", () => {
    const [same] = merge(false, named("a", "info-contact", {}), named("b", "info-contact", { profile: "redocly" }))
    expect(same?.decision).toBe("same")
    expect(same?.winner.origin.layer).toBe("a")
    const [mixed] = merge(
      false,
      named("a", "info-contact", {}),
      named("b", "info-contact", { profile: "redocly" }),
      named("c", "info-contact", { strength: "preset", severity: 0 }),
    )
    expect(mixed?.decision).toBe("explicit")
  })

  it("takes the highest layer's setting when the layers are ordered", () => {
    const [higher] = merge(true, named("a", "tag-description", { severity: 0 }), named("b", "tag-description", {}))
    expect(higher?.decision).toBe("precedence")
    expect(higher?.winner.origin.layer).toBe("a")
    const [same] = merge(true, named("a", "tag-description", {}), named("b", "tag-description", {}))
    expect(same?.decision).toBe("same")
    expect(same !== undefined && isConflict(same)).toBe(false)
  })

  it("leaves out cells of rules the catalog does not have", () => {
    expect(merge(false, named("a", "no-such-rule", {}))).toEqual([])
  })
})
