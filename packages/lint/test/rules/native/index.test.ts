import { describe, expect, it } from "vite-plus/test"
import {
  hasVendorFacet,
  NATIVE_GROUPS,
  nativeRules,
  type NativeRuleImplementation,
} from "../../../src/rules/native/index.ts"

const shape = (list: readonly (NativeRuleImplementation | undefined)[] | undefined) =>
  list?.map((item) => ({ ...item, create: typeof item?.create }))

describe("the native entry", () => {
  it("has every group's rules by canonical id, one implementation per group", () => {
    const ids = Object.values(NATIVE_GROUPS).flatMap((group) => Object.keys(group))
    expect(Object.keys(nativeRules).sort()).toEqual([...new Set(ids)].sort())
    // the cross-format rules on Arazzo are the `arazzo` group's implementations beside the schema and meta groups'
    // each implementation as its group has it, `create` wrapped (options.ts, vendor-facet.ts)
    expect(shape(nativeRules["typed-enum"])).toEqual(
      shape([NATIVE_GROUPS.schema["typed-enum"], NATIVE_GROUPS.arazzo["typed-enum"]]),
    )
    for (const [id, implementations] of Object.entries(nativeRules))
      expect(implementations.length).toBe(ids.filter((item) => item === id).length)
    expect(shape(nativeRules["server-security-defined"])).toEqual(
      shape([NATIVE_GROUPS.asyncapi["server-security-defined"]]),
    )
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
