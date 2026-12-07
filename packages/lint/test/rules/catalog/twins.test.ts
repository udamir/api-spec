import type { Rule } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { resolveRuleId } from "../../../src/rules/catalog/aliases.ts"
import {
  explicitSettings,
  plainFacet,
  targetCells,
  twinAliasOf,
  vendorFacetOf,
} from "../../../src/rules/catalog/cells.ts"
import { applyCompat } from "../../../src/rules/catalog/compat.ts"
import { compileCatalog } from "../../../src/rules/catalog/compile.ts"
import { loadCatalog } from "../../../src/rules/catalog/load.ts"
import type { CellSetting, ImplementationProvider } from "../../../src/rules/catalog/types.ts"
import { compileWritten, lintDocuments } from "../native-meta.ts"

// D-90: two Redocly ids of one catalog rule that select the same cells (`path-parameters-defined` and its deprecated
// `path-params-defined`) each keep their own cells, so a configuration that enables both reports under both ids.

const catalog = await loadCatalog(["api"])

const stub = (facets: readonly (string | null)[]): Rule => ({
  type: "native",
  name: "stub",
  description: JSON.stringify(facets),
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: null,
  on: ["oas:Operation"],
  needs: "raw",
  options: {},
  families: ["openapi"],
})

const provider: ImplementationProvider = ({ rule, versions, facets }) =>
  rule.id === "path-params" ? [{ rule: stub(facets), versions }] : []

const redocly = (id: string, severity = "error"): CellSetting[] =>
  explicitSettings(catalog, "redocly", id, { severity, layer: "redocly.yaml" }) ?? []

describe("twin aliases (D-90)", () => {
  it("give the later alias its own cells, vendor cells included", () => {
    const target = resolveRuleId(catalog, "redocly", "path-params-defined")?.targets[0]
    if (target === undefined) throw new Error("no target")
    const facets = targetCells(target, ["oas3_0"]).map((cell) => cell.facet)
    expect(facets).toEqual([
      "undefined@path-params-defined",
      "unused@path-params-defined",
      "x-webhooks:undefined@path-params-defined",
      "x-webhooks:unused@path-params-defined",
    ])
    expect(redocly("path-parameters-defined").some(({ cell }) => twinAliasOf(cell.facet) !== undefined)).toBe(false)
    expect(twinAliasOf("x-webhooks:unused@path-params-defined")).toBe("path-params-defined")
    expect([twinAliasOf(null), twinAliasOf("unused")]).toEqual([undefined, undefined])
    expect([plainFacet("@a"), plainFacet("unused@a"), plainFacet(null), plainFacet("unused")]).toEqual([
      null,
      "unused",
      null,
      "unused",
    ])
    const rule = catalog.rules.get("path-params")
    expect(rule && vendorFacetOf(rule, "x-webhooks:unused@path-params-defined")?.part).toBe("unused")
  })

  it("compile to one rule per id, each asked for the plain facets", () => {
    const settings = [...redocly("path-parameters-defined", "warn"), ...redocly("path-params-defined")]
    const { ruleset } = compileCatalog({ catalog, settings, implementations: [provider] })
    const rules = Object.values(ruleset.rules).filter((rule) => rule.canonical === "path-params")
    expect(rules.map((rule) => [rule.name, rule.code, rule.severity])).toEqual([
      ["path-parameters-defined", "path-parameters-defined", 1],
      ["path-params-defined", "path-params-defined", 0],
    ])
    expect(rules.map((rule) => rule.description)).toEqual([
      '["undefined","unused","x-webhooks:undefined","x-webhooks:unused"]',
      '["undefined","unused","x-webhooks:undefined","x-webhooks:unused"]',
    ])
  })

  it("are vendor-only: another profile drops the twin's cells, so the rule runs once", () => {
    const settings = [...redocly("path-parameters-defined"), ...redocly("path-params-defined")]
    for (const mode of ["native", "spectral"] as const) {
      const changed = applyCompat(catalog, settings, mode).settings
      const { ruleset } = compileCatalog({ catalog, settings: changed, implementations: [provider] })
      const names = Object.values(ruleset.rules)
        .filter((rule) => rule.canonical === "path-params")
        .map((rule) => rule.name)
      expect(names, mode).toEqual(["path-parameters-defined"])
    }
  })

  it("report a document under both ids, each with its own severity, as Redocly does", async () => {
    const document = [
      "openapi: 3.0.3",
      "info: { title: t, version: '1' }",
      "paths:",
      "  /pets/{id}:",
      "    get:",
      "      responses: { '200': { description: ok } }",
    ].join("\n")
    const ruleset = await compileWritten("redocly", {
      "path-parameters-defined": "error",
      "path-params-defined": "warn",
    })
    const results = await lintDocuments({ "openapi.yaml": document }, "openapi.yaml", ruleset)
    expect(results.map((result) => [result.code, result.severity, result.message])).toEqual([
      [
        "path-parameters-defined",
        0,
        "The operation does not define the path parameter `{id}` expected by path `/pets/{id}`.",
      ],
      [
        "path-params-defined",
        1,
        "The operation does not define the path parameter `{id}` expected by path `/pets/{id}`.",
      ],
    ])
  })
})
