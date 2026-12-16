import { describe, expect, it } from "vite-plus/test"
import { checkSpecs } from "../../../src/native/catalog/registry.ts"
import { RULES } from "../../../src/native/security/index.ts"

describe("security pack", () => {
  it("lists every rule once, in the security pack and category, outside the recommended preset", () => {
    const ids = RULES.map((spec) => spec.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(23)
    for (const spec of RULES) {
      expect(spec.pack, spec.id).toBe("security")
      expect(spec.category, spec.id).toBe("security")
      expect(spec.recommended, spec.id).toBe(false)
    }
  })

  it("passes the catalog's checks", () => {
    expect(checkSpecs(RULES)).toEqual([])
  })
})
