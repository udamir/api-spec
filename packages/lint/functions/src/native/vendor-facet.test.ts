import type { ModelNode } from "@aspec/lint-core"
import { describe, expect, it } from "vite-plus/test"
import { openapi, runNative } from "../../test/native-api-support.ts"
import { nativeRules } from "./index.ts"
import { onlyVendorFacet } from "./vendor-facet.ts"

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

  it("restricts rules without check or finalize and reports without a path", async () => {
    const { restrictToVendorFacet } = await import("./vendor-facet.ts")
    const request = { profile: "redocly" as const, options: {}, facets: ["x-webhooks"], alias: null }
    const base = { type: "native" as const, name: "r", description: null, message: null, severity: 1 as const }
    const ir = { ...base, recommended: true, formats: null, documentationUrl: null, on: [], needs: "raw" as const }
    const bare = restrictToVendorFacet(request, { ...ir, options: {}, families: null })
    expect("check" in bare).toBe(false)
    expect("finalize" in bare).toBe(false)
    const reports: string[] = []
    const node = { path: ["x-webhooks", "h"] } as unknown as ModelNode
    const other = { path: ["paths"] } as unknown as ModelNode
    const rule = restrictToVendorFacet(request, {
      ...ir,
      options: {},
      families: null,
      check: (_node, context) => context.report({ message: "here" }),
      finalize: (_state, context) => context.report({ message: "root", path: ["x-webhooks"] }),
    })
    const context = { report: (report: { message: string }) => reports.push(report.message) }
    rule.check?.(node, context as never, undefined)
    rule.check?.(other, context as never, undefined)
    rule.finalize?.(undefined, context as never)
    expect(reports).toEqual(["here", "root"])
  })

  it("names the facet alone", () => {
    const request = { profile: "redocly" as const, options: {}, alias: null }
    expect(onlyVendorFacet({ ...request, facets: ["x-webhooks"] })).toBe(true)
    expect(onlyVendorFacet({ ...request, facets: ["x-webhooks:2xx", "x-webhooks"] })).toBe(true)
    expect(onlyVendorFacet({ ...request, facets: [null, "x-webhooks"] })).toBe(false)
    expect(onlyVendorFacet({ ...request, facets: [] })).toBe(false)
  })
})
