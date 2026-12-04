import { describe, expect, it } from "vite-plus/test"
import { hasVendorFacet, NATIVE_GROUPS, nativeRules } from "./index.ts"

describe("the native entry", () => {
  it("has every group's rules by canonical id, each once", () => {
    const ids = Object.values(NATIVE_GROUPS).flatMap((group) => Object.keys(group))
    expect(new Set(ids).size).toBe(ids.length)
    expect(Object.keys(nativeRules).sort()).toEqual([...ids].sort())
    expect(nativeRules["server-security-defined"]).toEqual([NATIVE_GROUPS.asyncapi["server-security-defined"]])
  })
})

const request = (facets: readonly (string | null)[]) => ({ profile: "redocly" as const, options: {}, facets })

describe("hasVendorFacet", () => {
  it("selects the vendor facet named as such or per facet of an alias, never through a rule without facets", () => {
    expect(hasVendorFacet(request(["x-webhooks"]), "x-webhooks")).toBe(true)
    expect(hasVendorFacet(request(["undefined", "x-webhooks:undefined"]), "x-webhooks")).toBe(true)
    expect(hasVendorFacet(request([null]), "x-webhooks")).toBe(false)
    expect(hasVendorFacet(request(["x-webhooksy"]), "x-webhooks")).toBe(false)
  })
})
