import { describe, expect, it } from "vite-plus/test"
import { FIXTURE_DATA, fixtureCatalog } from "../catalog-fixture.ts"
import { catalogOf, parseCatalogPart } from "../../../src/rules/catalog/parse.ts"

const invalid = (value: unknown) => () => parseCatalogPart(value, "api")

const withRule = (patch: Record<string, unknown>) => ({ rules: [{ ...FIXTURE_DATA.rules[0], ...patch }] })

const withAlias = (patch: Record<string, unknown>) =>
  withRule({ aliases: [{ vendor: "spectral", id: "x", versions: ["oas2"], match: "reference", ...patch }] })

describe("parseCatalogPart", () => {
  it("reads rules, aliases and the vendor rules placed elsewhere, with defaults for absent members", () => {
    const catalog = fixtureCatalog()
    expect([...catalog.rules.keys()]).toEqual([
      "tag-description",
      "path-params",
      "no-identical-paths",
      "spectral-only",
      "redocly-only",
      "candidate",
      "owasp-rule",
      "protoapi-field-lower-snake-case",
    ])
    const tag = catalog.rules.get("tag-description")
    expect(tag?.aliases[0]).toEqual({
      vendor: "spectral",
      id: "tag-description",
      versions: ["oas2", "oas3_0", "oas3_1", "oas3_2"],
      facets: null,
      composite: false,
      match: "reference",
      spectral: { severity: "warn", recommended: true },
    })
    expect(tag?.aliases[2]?.redocly?.oas3_0).toEqual([null, "warn", "error", "error", null])
    expect(tag?.aliases[3]?.vacuum).toEqual({
      severity: "hint",
      recommended: true,
      presets: ["oas#recommended", "oas#all"],
    })
    expect(tag).toMatchObject({ pack: null, facets: [], categories: [], note: null, options: "scope (root|all)" })
    expect(catalog.rules.get("redocly-only")).toMatchObject({ native: null, vendorFacets: [], note: "no preset" })
    expect(catalog.rules.get("owasp-rule")?.pack).toBe("security")
    expect(catalog.notRules).toEqual([{ vendor: "vacuum", id: "json-schema-valid", reason: "JSON Schema mode" }])
    expect(catalog.outOfScope).toHaveLength(1)
    expect(parseCatalogPart({ rules: [] })).toEqual({ rules: [], notRules: [], outOfScope: [] })
  })

  it("names the path of invalid data", () => {
    expect(invalid([])).toThrow("Invalid catalog data at api: expected an object")
    expect(invalid({ rules: {} })).toThrow("at api/rules: expected a list")
    expect(invalid(withRule({ id: 1 }))).toThrow("at api/rules/0/id: expected a string")
    expect(invalid(withRule({ status: "draft" }))).toThrow(
      "at api/rules/0/status: expected one of core, candidate, pack",
    )
    expect(invalid(withAlias({ composite: "yes" }))).toThrow("at api/rules/0/aliases/0/composite: expected a boolean")
    expect(invalid(withAlias({ vendor: "eslint" }))).toThrow("aliases/0/vendor: expected one of spectral,")
    expect(invalid(withAlias({ redocly: { oas2: ["off"] } }))).toThrow("redocly/oas2: expected five preset severities")
    expect(invalid(withAlias({ redocly: { oas4: [] } }))).toThrow("redocly/oas4: expected one of oas2,")
    expect(invalid(withAlias({ redocly: { oas2: ["off", "warn", "fatal", null, null] } }))).toThrow(
      "redocly/oas2/2: expected one of error, warn, info, hint, off",
    )
  })
})

describe("catalogOf", () => {
  it("rejects a rule id defined twice", () => {
    const part = parseCatalogPart(withRule({}))
    expect(() => catalogOf([part, part])).toThrow("Invalid catalog data at rules/tag-description")
  })
})
