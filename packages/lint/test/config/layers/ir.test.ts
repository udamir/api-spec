import type { Rule } from "../../../src/core/index.ts"
import { loadCatalog } from "../../../src/rules/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { irView } from "../../../src/config/layers/ir.ts"

const rule = (name: string): Rule => ({
  type: "spectral",
  name,
  description: null,
  message: null,
  severity: 0,
  recommended: true,
  formats: null,
  documentationUrl: null,
  given: [],
  // oxlint-disable-next-line unicorn/no-thenable -- the IR rule member `then`
  then: [],
  resolved: true,
})

describe("irView", () => {
  it("gives a rule without formats every version of its alias", async () => {
    const catalog = await loadCatalog()
    const view = irView({
      catalog,
      layer: "/p/.spectral.yaml",
      dialect: "spectral",
      ruleset: {
        rules: { "info-contact": rule("info-contact") },
        formats: [],
        parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
        locationOverrides: [],
      },
      explicit: new Set(),
      key: "k",
      settings: [{ id: "no-such-rule", value: "error" }],
    })
    expect(view.cells.map(({ cell }) => cell.version)).toEqual(["oas2", "oas3_0", "oas3_1", "oas3_2"])
    expect(view.cells[0]?.setting).toMatchObject({ strength: "preset", severity: 0, profile: "spectral" })
    expect(view.custom).toEqual([])
  })
})
