import { describe, expect, it } from "vite-plus/test"
import { loadNativeCatalog } from "../../../src/native/index.ts"
import { catalogFacts } from "../../../src/convert/settings/context.ts"

describe("catalogFacts", () => {
  it("reads the native catalog", async () => {
    const catalog = await loadNativeCatalog()
    const facts = await catalogFacts(catalog)
    const [spec] = catalog.specs
    if (spec === undefined) throw new Error("an empty native catalog")
    expect(facts.has(spec.id)).toBe(true)
    expect(facts.familiesOf(spec.id)).toEqual(spec.families)
    expect(["error", "warn", "info", "hint", "off"]).toContain(facts.severityOf(spec.id))
    expect(facts.optionsOf(spec.id)).toEqual(expect.any(Array))
    expect(facts.presetIds("recommended").size).toBeGreaterThan(0)
    expect(facts.presetIds("none" as never)).toEqual(new Set())
    expect(facts.has("no-such-rule")).toBe(false)
    expect(facts.familiesOf("no-such-rule")).toEqual([])
    expect(facts.severityOf("no-such-rule")).toBe("warn")
    expect(facts.optionsOf("no-such-rule")).toBeUndefined()
    expect(facts.presetName("recommended")).toMatch(/:recommended$/)
    const withOptions = catalog.specs.find((item) => item.options !== undefined)
    if (withOptions !== undefined) expect(facts.optionsOf(withOptions.id)?.length).toBeGreaterThan(0)
  })
})
