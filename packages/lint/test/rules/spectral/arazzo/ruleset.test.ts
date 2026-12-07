// spectral:arazzo as compiled IR: compiled on first read of `builtinRulesets["spectral:arazzo"]`, its functions named
// and validated as Spectral's and loaded with `src/rules/spectral/arazzo` on their first call.

import type { Format, FunctionContext } from "../../../../src/core/index.ts"
import * as functions from "../../../../src/rules/spectral/arazzo/index.ts"
import { arazzo1_0 } from "../../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { arazzoFunctions, arazzoRuleset, builtinRulesets, loadArazzoSchemas } from "../../../../src/rules/index.ts"
import { stub } from "../../../../src/rules/spectral/arazzo/ruleset.ts"

const context = (formats: ReadonlySet<Format>): FunctionContext => ({
  document: {
    source: null,
    data: {},
    diagnostics: [],
    formats,
    getRangeForJsonPath: () => undefined,
    trapAccess: (v) => v,
    parserResult: { data: {}, diagnostics: [] },
  },
  documentInventory: {} as FunctionContext["documentInventory"],
  rule: { name: "rule", description: null, message: null, severity: 0, resolved: true, formats: null },
  path: [],
})

describe("spectral:arazzo", () => {
  it("is compiled once, on first read, and served as a catalog preset", () => {
    const ruleset = builtinRulesets["spectral:arazzo"]
    expect(arazzoRuleset()).toBe(arazzoRuleset())
    expect(builtinRulesets["spectral:arazzo"]).toBe(ruleset)
    expect(Object.keys(ruleset?.rules ?? {})).toEqual(Object.keys(arazzoRuleset().rules))
    expect(ruleset?.name).toBe("spectral:arazzo")
    expect(Object.keys(ruleset?.rules ?? {})).toHaveLength(22)
    expect(ruleset?.formats).toEqual([arazzo1_0])
    expect(ruleset?.documentationUrl).toBe("https://meta.stoplight.io/docs/spectral/docs/reference/arazzo-rules.md")
  })

  it("has stand-ins with the names and option validators of the real functions", async () => {
    const lazy = arazzoFunctions()
    const real: Record<string, unknown> = {
      ...functions.arazzoFunctions,
      arazzoDocumentSchema: functions.createArazzoDocumentSchema(await loadArazzoSchemas()),
    }
    expect(Object.keys(lazy).sort()).toEqual(Object.keys(real).sort())
    for (const [name, fn] of Object.entries(lazy)) {
      const theirs = real[name] as typeof fn
      expect(fn.name).toBe(theirs.name)
      expect(typeof fn.validator).toBe(typeof theirs.validator)
      if (fn.validator !== undefined)
        expect(() => fn.validator?.({})).toThrow(`"${name}" function does not accept any options`)
    }
  })

  it("has stand-ins that report nothing", () => {
    expect(stub("arazzoStepIdUniqueness")({}, null, context(new Set()))).toBeUndefined()
    expect(stub("arazzoStepValidation")({}, null, context(new Set()))).toBeUndefined()
  })

  it("loads a function on its first call and calls it synchronously afterwards", async () => {
    const lazy = arazzoFunctions()
    const document = { arazzo: "1.0.0", workflows: [{ workflowId: "a" }, { workflowId: "a" }] }
    const first = lazy["arazzoWorkflowIdUniqueness"]?.(document, null, context(new Set([arazzo1_0])))
    expect(first).toBeInstanceOf(Promise)
    const expected = [
      {
        message: `"workflowId" must be unique across all workflows. "a" is duplicated.`,
        path: ["workflows", 1, "workflowId"],
      },
    ]
    expect(await first).toEqual(expected)
    expect(lazy["arazzoWorkflowIdUniqueness"]?.(document, null, context(new Set([arazzo1_0])))).toEqual(expected)
  })

  it("validates documents with the vendored Arazzo schema", async () => {
    const schema = arazzoFunctions()["arazzoDocumentSchema"]
    const results = await schema?.({ arazzo: "1.0.0" }, null, context(new Set([arazzo1_0])))
    expect(results).toEqual([
      { message: 'must have required property "info"', path: [] },
      { message: 'must have required property "sourceDescriptions"', path: [] },
      { message: 'must have required property "workflows"', path: [] },
    ])
    const schemas = await loadArazzoSchemas()
    expect(Reflect.get(schemas.arazzo1_0, "$id")).toBe("https://spec.openapis.org/arazzo/1.0/schema/2024-08-01")
    expect(schemas.references?.map((s) => Reflect.get(s, "$id"))).toEqual([
      "https://stoplight.io/json-schema/draft/2020-12",
      "https://stoplight.io/json-schema/draft/2020-12/meta/validation",
    ])
  })
})
