import { describe, expect, it } from "vite-plus/test"
import * as api from "../../../src/rules/buf/index.ts"
import { BUF_LINT_CATEGORIES, BUF_LINT_RULES } from "../../../src/rules/buf/table.ts"

describe("BUF_LINT_RULES", () => {
  const specs = Object.values(BUF_LINT_RULES)

  it("lists buf's 47 lint rule IDs, all but PROTOVALIDATE implemented", () => {
    expect(specs).toHaveLength(47)
    expect(specs.filter((spec) => spec.function === null).map((spec) => spec.id)).toEqual(["PROTOVALIDATE"])
    expect(specs.filter((spec) => spec.deprecated).map((spec) => spec.id)).toEqual(["IMPORT_NO_WEAK"])
  })

  it("has the rule counts of buf's specs: 41 in v1beta1, 44 in v1, 46 in v2, 35 defaults in v2", () => {
    const count = (version: api.BufConfigVersion): number => specs.filter((spec) => spec.versions[version]).length
    expect([count("v1beta1"), count("v1"), count("v2")]).toEqual([41, 44, 46])
    expect(specs.filter((spec) => spec.versions.v2?.default === true)).toHaveLength(35)
  })

  it("uses only the categories of each version", () => {
    for (const spec of specs) {
      for (const [version, inVersion] of Object.entries(spec.versions)) {
        const known = BUF_LINT_CATEGORIES[version as api.BufConfigVersion]
        expect(inVersion.categories.filter((category) => !known.includes(category))).toEqual([])
      }
    }
  })

  it("exports every rule function under its buf name", () => {
    const functions = new Set(Object.values(api).filter((value) => typeof value === "function"))
    for (const spec of specs) if (spec.function !== null) expect(functions.has(spec.function)).toBe(true)
  })
})
