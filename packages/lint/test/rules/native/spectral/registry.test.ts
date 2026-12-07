import { describe, expect, it } from "vite-plus/test"
import { nativeRules } from "../../../../src/rules/native/index.ts"
import { spectralRules } from "../../../../src/rules/native/spectral/registry.ts"

describe("the ports of the resolved-tree rules", () => {
  it("serve the native profile only, under canonical ids the native entry lists", () => {
    for (const [id, port] of Object.entries(spectralRules)) {
      expect(port.profiles).toEqual(["native"])
      expect(nativeRules[id]?.length).toBeGreaterThan(0)
    }
  })

  it("have their options checked by the native entry", () => {
    const [port] = nativeRules["oas2-anyOf"] ?? []
    expect(() => port?.create({ profile: "native", options: { other: 1 }, facets: [null] })).toThrow(
      '"other" is not an option of this rule',
    )
    const [latest] = nativeRules["latest-version"] ?? []
    expect(() => latest?.create({ profile: "native", options: { latest: 3 }, facets: [null] })).toThrow(
      '"latest" must be a version',
    )
  })

  it("build rules that run once per document, on the formats of the vendor rules", () => {
    const rule = spectralRules["step-stepId"]?.create({ profile: "native", options: {}, facets: [null] })
    expect(rule?.on).toBeUndefined()
    expect(rule?.tree?.follow).toBe("resolved")
    expect(rule?.formats?.map((format) => format.displayName)).toEqual(["Arazzo 1.0.x"])
    expect(rule?.documentationUrl).toBeNull()
  })
})

describe("a rule's run", () => {
  it("run on the tree engine's walk of the bundle", () => {
    const rule = spectralRules["oas2-api-host"]?.create({ profile: "native", options: {}, facets: [null] })
    const tree = rule?.tree
    const reports: unknown[] = []
    const ctx = (bundle: unknown) => ({ state: { run: undefined }, bundle, report: (r: unknown) => reports.push(r) })
    expect(() => tree?.finalize?.(ctx(undefined) as never)).toThrow("walk the bundle")
    // without the walked data, the entry as written
    tree?.finalize?.(ctx({ data: { swagger: "2.0" } }) as never)
    tree?.finalize?.(ctx({ data: undefined, root: { swagger: "2.0", host: "h" } }) as never)
    expect(reports).toEqual([{ message: 'API has no "host"', at: [] }])
  })
})
