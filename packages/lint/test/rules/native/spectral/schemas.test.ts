import type { NativeRuleContext, NativeReport, ResolvedValues } from "../../../../src/core/index.ts"
import { aas2_6 } from "../../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import type { NativeSchemas } from "../../../../src/rules/native/types.ts"
import { documentSchemaPort, payloadSchemaPort } from "../../../../src/rules/native/spectral/schemas.ts"

const noSchemas = (): Promise<never> => Promise.reject(new Error("no schemas here"))

/** A context over a document whose resolved tree is the document itself. */
const contextOf = (data: unknown, reports: NativeReport[], values = true): NativeRuleContext => {
  const resolved: ResolvedValues = { tree: data, bundlePath: (path) => [...path] }
  return {
    report: (report: NativeReport) => reports.push(report),
    document: { data, formats: new Set([aas2_6]) },
    root: data,
    ...(values ? { resolvedValues: () => resolved } : {}),
  } as unknown as NativeRuleContext
}

describe("the ports of Spectral's checks with the official JSON Schemas", () => {
  it("serve the JSON Schema variant of document-schema only", () => {
    const typeTree = documentSchemaPort.create({
      profile: "native",
      options: { validator: "type-tree" },
      facets: [null],
    })
    expect(typeTree.families).toEqual([])
    const jsonSchema = documentSchemaPort.create({ profile: "native", options: {}, facets: [null] })
    expect(jsonSchema.families).toEqual(["asyncapi", "arazzo"])
    expect(documentSchemaPort.replaces).toContain("asyncapi-3-document-resolved")
    expect(() => documentSchemaPort.create({ profile: "native", options: { validator: 1 }, facets: [null] })).toThrow()
  })

  it("load their schemas once, and report a load that failed as the rule's error", async () => {
    const schemas: NativeSchemas = { asyncApi: noSchemas, arazzo: noSchemas }
    const rule = payloadSchemaPort.create({ profile: "native", options: {}, facets: [null], schemas })
    const loading = rule.load?.()
    expect(loading).toBeInstanceOf(Promise)
    await loading
    expect(rule.load?.()).toBeUndefined()
    expect(() => rule.finalize?.(undefined, contextOf({}, []))).toThrow("no schemas here")
  })

  it("cannot run without schemas or a resolved tree", async () => {
    const bare = payloadSchemaPort.create({ profile: "native", options: {}, facets: [null] })
    expect(bare.load?.()).toBeUndefined()
    expect(() => bare.finalize?.(undefined, contextOf({}, []))).toThrow("The host gives no document schemas")
    const schemas: NativeSchemas = {
      asyncApi: () => Promise.resolve({}),
      arazzo: () => Promise.resolve({ arazzo1_0: {} }),
    }
    const rule = documentSchemaPort.create({ profile: "native", options: {}, facets: [null], schemas })
    await rule.load?.()
    expect(() => rule.finalize?.(undefined, contextOf({}, [], false))).toThrow("The resolved tree is not available")
  })

  it("throw when they run before their schemas loaded", () => {
    const schemas: NativeSchemas = { asyncApi: noSchemas, arazzo: noSchemas }
    const rule = documentSchemaPort.create({ profile: "native", options: {}, facets: [null], schemas: { ...schemas } })
    expect(() => rule.finalize?.(undefined, contextOf({}, []))).toThrow("were not loaded before the lint")
  })

  it("read message traits written as a list", async () => {
    const schemas: NativeSchemas = {
      asyncApi: () => Promise.resolve({}),
      arazzo: () => Promise.resolve({ arazzo1_0: {} }),
    }
    const rule = payloadSchemaPort.create({ profile: "native", options: {}, facets: [null], schemas })
    await rule.load?.()
    const reports: NativeReport[] = []
    rule.finalize?.(undefined, contextOf({ components: { messageTraits: [{ payload: {} }, null] } }, reports))
    // the empty schemas of this host do not compile: one result, at the trait's payload
    expect(reports.map((report) => report.path)).toEqual([["components", "messageTraits", "0", "payload"]])
  })

  it("check what the formats name nothing for: no results", async () => {
    const schemas: NativeSchemas = {
      asyncApi: () => Promise.resolve({}),
      arazzo: () => Promise.resolve({ arazzo1_0: {} }),
    }
    const reports: NativeReport[] = []
    for (const port of [documentSchemaPort, payloadSchemaPort]) {
      const rule = port.create({ profile: "native", options: {}, facets: [null], schemas })
      await rule.load?.()
      const context = contextOf({ components: { messages: { m: { payload: {} } } } }, reports)
      rule.finalize?.(undefined, { ...context, document: { ...context.document, formats: null } })
    }
    expect(reports).toEqual([])
  })
})
