// The repository's catalog data: the coverage check (also `pnpm check:catalog`), the Spectral rulesets compiled from
// the catalog equal to today's IR (design 14 §14.7), the presets' counts and the vendor-only cells.

import { describe, expect, it } from "vite-plus/test"
import { checkCatalog } from "../../../scripts/catalog/coverage.ts"
import {
  asyncApiRuleset,
  builtinRulesets,
  compileCatalog,
  loadCatalog,
  oasRuleset,
  presetSettings,
  spectralImplementation,
  type BuiltinRuleset,
  type PresetMode,
} from "../src/index.ts"

const catalog = await loadCatalog()
const provider = spectralImplementation(builtinRulesets)

describe("catalog data", () => {
  it("places every vendor rule (the coverage check)", async () => {
    const report = await checkCatalog()
    expect(report.problems).toEqual([])
    expect(report.aliases).toEqual({
      spectral: 150,
      redocly: 105,
      "asyncapi-parser": 40,
      vacuum: 165,
      "spectral-owasp": 32,
      buf: 47,
      "api-linter": 350,
    })
    expect(report.ambiguous).toEqual(["oas3-api-servers", "oas3-valid-schema-example", "asyncapi-message-examples"])
  })

  const cases: [string, BuiltinRuleset][] = [
    ["spectral:oas", oasRuleset],
    ["spectral:asyncapi", asyncApiRuleset],
  ]
  for (const [name, base] of cases)
    for (const mode of ["recommended", "all", "off"] satisfies PresetMode[])
      it(`compiles ${name} (${mode}) to today's Spectral rules with their result codes`, () => {
        const { ruleset, missing } = compileCatalog({
          catalog,
          settings: presetSettings(catalog, name, mode),
          implementations: [provider],
        })
        expect(Object.keys(ruleset.rules).sort()).toEqual(Object.keys(base.rules).sort())
        for (const [ruleName, rule] of Object.entries(ruleset.rules)) {
          const { code, canonical, enabled, ...rest } = rule
          const today = base.rules[ruleName]
          expect({ ...rest, enabled: today?.enabled }).toEqual(today)
          expect(rule.formats).toBe(today?.formats)
          expect(code).toBe(ruleName)
          expect(catalog.rules.get(canonical ?? "")?.aliases.some((alias) => alias.id === ruleName)).toBe(true)
          expect(enabled).toBe(mode === "all" || (mode === "recommended" && today?.recommended === true))
        }
        expect(missing).toEqual([])
      })
})

const rulesOn = (name: string) =>
  new Set(
    presetSettings(catalog, name)
      .filter(({ setting }) => setting.enabled)
      .map(({ cell }) => cell.rule),
  )

const xWebhooks = (name: string) => presetSettings(catalog, name).filter(({ cell }) => cell.facet === "x-webhooks")

describe("presets over the catalog", () => {
  it("fast-lint:recommended has the 105 rules of D-56", () => {
    expect(rulesOn("fast-lint:recommended").size).toBe(105)
  })

  it("selects Redocly's x-webhooks cells only through Redocly's presets (owner decision 2026-12-04)", () => {
    expect(xWebhooks("redocly:all").length).toBeGreaterThan(30)
    expect(xWebhooks("redocly:all").every(({ cell }) => cell.version === "oas3_0")).toBe(true)
    for (const name of ["fast-lint:all", "fast-lint:recommended", "spectral:oas", "vacuum:all"])
      expect(xWebhooks(name)).toEqual([])
  })
})
