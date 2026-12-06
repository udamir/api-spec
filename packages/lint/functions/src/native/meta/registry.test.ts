import { describe, expect, it } from "vite-plus/test"
import { metaRules } from "./registry.ts"

describe("the C4a registry", () => {
  it("builds an IR rule for each canonical id under both profiles", () => {
    expect(Object.keys(metaRules)).toHaveLength(19)
    for (const [id, implementation] of Object.entries(metaRules))
      for (const profile of implementation.profiles) {
        const rule = implementation.create({ profile, options: {}, facets: [null], alias: null })
        expect([id, rule.type, rule.needs, (rule.on ?? []).length > 0 || rule.tree !== undefined]).toEqual([
          id,
          "native",
          "raw",
          true,
        ])
      }
  })
})
