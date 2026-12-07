import { describe, expect, it } from "vite-plus/test"
import { describeRule, rulesNamed } from "../../../src/rules/catalog/describe.ts"
import { loadCatalog } from "../../../src/rules/catalog/load.ts"

const catalog = await loadCatalog()

describe("describeRule", () => {
  it("gives the metadata, the origins and the presets enabling the rule by version", () => {
    const rule = catalog.rules.get("no-empty-servers")!
    const description = describeRule(catalog, rule)
    expect(description).toMatchObject({
      id: "no-empty-servers",
      category: "servers",
      status: "core",
      native: { severity: "warn", recommended: true },
    })
    expect(description.origins.map((origin) => `${origin.vendor}:${origin.id}`)).toContain("redocly:no-empty-servers")
    expect(description.origins.find((origin) => origin.vendor === "vacuum")).toMatchObject({ composite: true })
    const presets = Object.fromEntries(description.presets.map((use) => [use.preset, use.severities]))
    expect(presets["redocly:recommended"]).toEqual([{ severity: "error", versions: ["oas3_0", "oas3_1", "oas3_2"] }])
    expect(presets["vacuum:all"]).toEqual([
      { severity: "warn", versions: ["oas3_0", "oas3_1", "oas3_2"] },
      { severity: "error", versions: ["async3"] },
    ])
    expect(presets["aspec:recommended"]).toHaveLength(1)
    expect(describeRule(catalog, rule)).toEqual(description)
  })

  it("adds presets outside the catalog, and has none for a rule no preset enables", () => {
    const rule = catalog.rules.get("protoapi-comment-enum")!
    expect(describeRule(catalog, rule).presets).toEqual([])
    const use = {
      preset: "aspec:protoapi",
      severities: [{ severity: "error" as const, versions: ["proto" as const] }],
    }
    expect(describeRule(catalog, rule, [use]).presets).toEqual([use])
  })
})

describe("rulesNamed", () => {
  it("finds a canonical id, else every rule a vendor id names, in catalog order", () => {
    expect(rulesNamed(catalog, "operation-tags").map(({ rule, vendors }) => [rule.id, vendors])).toEqual([
      ["operation-tags", []],
    ])
    expect(rulesNamed(catalog, "oas3-api-servers").map(({ rule, vendors }) => [rule.id, vendors])).toEqual([
      ["no-empty-servers", ["spectral", "vacuum"]],
      ["no-server-trailing-slash", ["vacuum"]],
    ])
    expect(rulesNamed(catalog, "FIELD_LOWER_SNAKE_CASE").map(({ rule }) => rule.id)).toEqual([
      "protoapi-field-lower-snake-case",
    ])
  })

  it("rejects an id no table has", () => {
    expect(() => rulesNamed(catalog, "no-such-rule")).toThrow('Unknown rule "no-such-rule"')
  })
})
