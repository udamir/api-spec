import { describe, expect, it } from "vite-plus/test"
import { openapi, runNative } from "../native-api-support.ts"
import { nativeRules } from "../../../src/rules/native/index.ts"
import { onlyVendorFacet } from "../../../src/rules/native/vendor-facet.ts"

const implementationOf = (id: string) => {
  const [found] = nativeRules[id] ?? []
  if (found === undefined) throw new Error(id)
  return found
}

const doc = openapi("3.0.3", {
  paths: { "/a": { get: { responses: {} } } },
  "x-webhooks": { hook: { post: { responses: {} } } },
})

describe("a request of the x-webhooks facet alone", () => {
  it("reports only below x-webhooks, so the native rule and the Redocly cell together report each problem once", () => {
    const rule = implementationOf("operation-operationId")
    const native = runNative(rule, doc)
    const cell = runNative(rule, doc, { profile: "redocly", facets: ["x-webhooks"] })
    expect(native).toEqual(['/paths//a/get/operationId@key Operation has no "operationId"'])
    expect(cell).toEqual(["/x-webhooks/hook/post/operationId@key Operation object should contain `operationId` field."])
    // the Redocly preset's own rule, with every facet, is unchanged
    expect(runNative(rule, doc, { profile: "redocly", facets: [null, "x-webhooks"] })).toEqual([
      "/paths//a/get/operationId@key Operation object should contain `operationId` field.",
      "/x-webhooks/hook/post/operationId@key Operation object should contain `operationId` field.",
    ])
  })

  it("keeps finalize results below x-webhooks that depend on the rest of the document", () => {
    const twice = openapi("3.0.3", {
      paths: { "/a": { get: { operationId: "same", responses: {} } } },
      "x-webhooks": { hook: { post: { operationId: "same", responses: {} } } },
    })
    const cell = runNative(implementationOf("operation-operationId-unique"), twice, {
      profile: "redocly",
      facets: ["x-webhooks"],
    })
    expect(cell).toEqual(["/x-webhooks/hook/post/same Every operation must have a unique `operationId`."])
  })

  it("leaves a rule without a port as it is", async () => {
    const { restrictToVendorFacet } = await import("../../../src/rules/native/vendor-facet.ts")
    const request = { profile: "redocly" as const, options: {}, facets: ["x-webhooks"], alias: null }
    const base = { type: "native" as const, name: "r", description: null, message: null, severity: 1 as const }
    const ir = { ...base, recommended: true, formats: null, documentationUrl: null, needs: "raw" as const }
    const bare = { ...ir, options: {}, families: null }
    expect(restrictToVendorFacet(request, bare)).toBe(bare)
  })

  it("names the facet alone", () => {
    const request = { profile: "redocly" as const, options: {}, alias: null }
    expect(onlyVendorFacet({ ...request, facets: ["x-webhooks"] })).toBe(true)
    expect(onlyVendorFacet({ ...request, facets: ["x-webhooks:2xx", "x-webhooks"] })).toBe(true)
    expect(onlyVendorFacet({ ...request, facets: [null, "x-webhooks"] })).toBe(false)
    expect(onlyVendorFacet({ ...request, facets: [] })).toBe(false)
  })
})
