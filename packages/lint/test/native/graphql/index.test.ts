import { describe, expect, it } from "vite-plus/test"
import { checkSpecs } from "../../../src/native/index.ts"
import { RULES } from "../../../src/native/graphql/index.ts"

describe("GraphQL rules", () => {
  it("list every rule of the folder once, and pass the catalog's checks", () => {
    expect(RULES.map((spec) => spec.id)).toEqual([
      "schema-valid",
      "description-present",
      "deprecation-reason-present",
      "type-name-pascal",
      "field-name-camel",
      "argument-name-camel",
      "enum-value-upper",
      "input-type-suffix",
      "field-no-type-prefix",
      "type-reachable",
      "root-types-named",
      "id-field-present",
    ])
    expect(checkSpecs(RULES)).toEqual([])
  })

  it("run on GraphQL schemas only; recommended as planned", () => {
    expect(RULES.every((spec) => spec.families.length === 1 && spec.families[0] === "graphapi")).toBe(true)
    expect(RULES.filter((spec) => !spec.recommended).map((spec) => spec.id)).toEqual([
      "input-type-suffix",
      "root-types-named",
      "id-field-present",
    ])
  })
})

describe("GraphQL rules' load", () => {
  it("is one shared loader, done once loaded", async () => {
    const loads = new Set(RULES.map((spec) => spec.load))
    expect(loads.size).toBe(1)
    const [load] = loads
    await load?.()
    expect(load?.()).toBeUndefined()
  })
})
