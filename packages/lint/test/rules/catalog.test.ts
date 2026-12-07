// The repository's catalog data: the coverage check (also `pnpm check:catalog`), the Spectral rulesets compiled from
// the catalog equal to their definitions' IR (design 14 §14.7), the built-in rulesets equal to that compilation, the
// presets' counts and the vendor-only cells.

import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Rule } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { NATIVE_WORDING } from "../../src/rules/catalog/native-wording.ts"
import { checkCatalog } from "../../scripts/catalog/coverage.ts"
import { DATA_DIR, serialize } from "../../scripts/catalog/generate.ts"
import { PRESETS_FILE, spectralPresetsData } from "../../scripts/catalog/spectral-presets.ts"
import {
  aas2,
  aas2_0,
  aas2_6,
  aas3,
  aas3_0,
  aas3_1,
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
} from "../../src/model/index.ts"
import {
  builtinRulesets,
  compileCatalog,
  coveringAlias,
  detectionFormats,
  explicitSettings,
  type ImplementationRequest,
  compileSpectralPreset,
  loadCatalog,
  presetSettings,
  SPECTRAL_IMPLEMENTATIONS,
  spectralImplementation,
  type PresetMode,
  type SpectralPresetName,
} from "../../src/rules/index.ts"

const catalog = await loadCatalog()
const implementations = {
  "spectral:oas": SPECTRAL_IMPLEMENTATIONS["spectral:oas"](),
  "spectral:asyncapi": SPECTRAL_IMPLEMENTATIONS["spectral:asyncapi"](),
  "spectral:arazzo": SPECTRAL_IMPLEMENTATIONS["spectral:arazzo"](),
}
const provider = spectralImplementation(implementations)
const PRESETS = Object.keys(implementations) as SpectralPresetName[]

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
      "graphql-eslint": 33,
    })
    expect(report.ambiguous).toEqual(["oas3-api-servers", "oas3-valid-schema-example", "asyncapi-message-examples"])
  })

  for (const name of PRESETS)
    for (const mode of ["recommended", "all", "off"] satisfies PresetMode[])
      it(`compiles ${name} (${mode}) to its definition's Spectral rules with their result codes`, () => {
        const base = implementations[name]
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

  it("has the presets the generator compiled (data/spectral-presets.json)", () => {
    const api: unknown = JSON.parse(readFileSync(join(DATA_DIR, "api.json"), "utf8"))
    expect(readFileSync(join(DATA_DIR, PRESETS_FILE), "utf8")).toBe(serialize(spectralPresetsData(api)))
  })
})

describe("built-in Spectral rulesets", () => {
  it.each(PRESETS)("%s is the catalog preset over its Spectral implementation", (name) => {
    const compiled = compileSpectralPreset(name, implementations[name], { catalog })
    const builtin = builtinRulesets[name]
    expect(builtin).toEqual(compiled)
    expect(Object.keys(builtin?.rules ?? {})).toEqual(Object.keys(implementations[name].rules))
    expect(builtin?.formats).toBe(implementations[name].formats)
    expect(compiled.notes).toBeUndefined()
  })

  it.each(PRESETS)("%s is unchanged under --compat spectral", (name) => {
    expect(compileSpectralPreset(name, implementations[name], { catalog, compat: "spectral" })).toEqual(
      builtinRulesets[name],
    )
  })

  it("gives vacuum's ids as result codes under --compat vacuum, rule names staying Spectral's", () => {
    const { rules, notes } = compileSpectralPreset("spectral:oas", implementations["spectral:oas"], {
      catalog,
      compat: "vacuum",
    })
    expect(notes).toBeUndefined()
    expect(rules["oas3-valid-media-example"]?.code).toBe("oas3-valid-schema-example")
    expect(rules["operation-tags"]?.code).toBe("operation-tags")
    // one Spectral rule serves every cell of its setting: no `#2` split where vacuum's id covers part of them
    expect(Object.keys(rules).filter((ruleName) => ruleName.includes("#"))).toEqual([])
    expect(rules["oas3-server-variables"]?.code).toBe("oas3-server-variables")
  })

  it("keeps Spectral's rules where --compat native or redocly has no implementation yet, with notes", () => {
    for (const compat of ["native", "redocly"] as const)
      for (const name of PRESETS) {
        const compiled = compileSpectralPreset(name, implementations[name], { catalog, compat })
        expect(Object.keys(compiled.rules)).toEqual(Object.keys(implementations[name].rules))
        expect(compiled.rules).toEqual(
          compat === "native"
            ? nativeWording(builtinRulesets[name]?.rules ?? {}, compiled.rules)
            : builtinRulesets[name]?.rules,
        )
        expect(
          compiled.notes?.every((note) => note.endsWith(`has no ${compat} implementation and keeps its own profile`)),
        ).toBe(true)
      }
  })
})

const clausesOf = (rule: Rule | undefined): Record<string, unknown> =>
  rule?.type === "spectral" ? Object.fromEntries(Object.entries(rule).filter(([key]) => key === "then")) : {}

/**
 * The Spectral rules as `--compat native` gives them without native implementations: Spectral-only rules with
 * aspec lint's wording (their functions wrapped where the wording rewords the function's text).
 */
const nativeWording = (
  rules: Readonly<Record<string, Rule>>,
  compiled: Readonly<Record<string, Rule>>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(rules).map(([id, rule]) => {
      const wording = NATIVE_WORDING[id]
      if (wording === undefined) return [id, rule]
      // a reworded function's text: the compiled rule's wrapped clauses
      const own = wording.error === undefined ? rule : compiled[id]
      return [id, { ...own, ...rule, message: wording.message, ...(own === rule ? {} : clausesOf(own)) }]
    }),
  )

const rulesOn = (name: string) =>
  new Set(
    presetSettings(catalog, name)
      .filter(({ setting }) => setting.enabled)
      .map(({ cell }) => cell.rule),
  )

const xWebhooks = (name: string) =>
  presetSettings(catalog, name).filter(({ cell }) => cell.facet?.startsWith("x-webhooks") === true)

describe("presets over the catalog", () => {
  it("aspec:recommended has the 105 rules of D-56 and the 11 spec-level GraphQL rules (TR-43)", () => {
    expect(rulesOn("aspec:recommended").size).toBe(105 + 11)
  })

  it("selects Redocly's x-webhooks cells only through Redocly's presets (owner decision 2026-12-04)", () => {
    expect(xWebhooks("redocly:all").length).toBeGreaterThan(30)
    expect(xWebhooks("redocly:all").every(({ cell }) => cell.version === "oas3_0")).toBe(true)
    for (const name of ["aspec:all", "aspec:recommended", "spectral:oas", "vacuum:all"])
      expect(xWebhooks(name)).toEqual([])
  })
})

const optionsOf = (preset: string, rule: string) =>
  presetSettings(catalog, preset).find(({ cell }) => cell.rule === rule)?.setting.options

describe("vendor cells per alias and preset options", () => {
  it("gives each Redocly alias of a rule its own x-webhooks cells, one per facet it covers", () => {
    const cells = (id: string) =>
      (explicitSettings(catalog, "redocly", id, { severity: "error", layer: "t" }) ?? [])
        .filter(({ cell }) => cell.version === "oas3_0")
        .map(({ cell }) => cell.facet)
    expect(cells("no-undefined-server-variable")).toEqual([
      "undefined",
      "unused",
      "x-webhooks:undefined",
      "x-webhooks:unused",
    ])
    expect(cells("no-server-variables-empty-enum")).toEqual([
      "empty-enum",
      "default-not-in-enum",
      "x-webhooks:empty-enum",
      "x-webhooks:default-not-in-enum",
    ])
    const rule = catalog.rules.get("server-variables")!
    expect(
      coveringAlias(rule, { rule: rule.id, version: "oas3_0", facet: "x-webhooks:empty-enum" }, "redocly")?.id,
    ).toBe("no-server-variables-empty-enum")
    expect(coveringAlias(rule, { rule: rule.id, version: "oas3_0", facet: "unused" }, "redocly")?.id).toBe(
      "no-undefined-server-variable",
    )
  })

  it("compiles both aliases with their own display ids and facets", () => {
    const requests: ImplementationRequest[] = []
    const settings = ["no-undefined-server-variable", "no-server-variables-empty-enum"].flatMap(
      (id) => explicitSettings(catalog, "redocly", id, { severity: "error", layer: "t" }) ?? [],
    )
    compileCatalog({ catalog, settings, implementations: [(request) => (requests.push(request), [])] })
    expect(requests.map(({ setting, facets }) => [setting.displayId, facets])).toEqual([
      ["no-undefined-server-variable", ["undefined", "unused", "x-webhooks:undefined", "x-webhooks:unused"]],
      [
        "no-server-variables-empty-enum",
        ["empty-enum", "default-not-in-enum", "x-webhooks:empty-enum", "x-webhooks:default-not-in-enum"],
      ],
    ])
  })

  it("sets the options a Redocly preset sets besides the severity", () => {
    expect(optionsOf("redocly:all", "request-mime-type")).toEqual({ allowedValues: ["application/json"] })
    expect(optionsOf("redocly:recommended", "valid-media-example")).toEqual({ allowAdditionalProperties: false })
    expect(optionsOf("redocly:all", "valid-media-example")).toEqual({})
  })

  it("detects the minor formats of the family formats a compiled ruleset names", () => {
    expect(detectionFormats([oas2, oas3, oas3_1, aas3])).toEqual([
      oas2,
      oas3,
      oas3_0,
      oas3_1,
      oas3_2,
      aas3,
      aas3_0,
      aas3_1,
    ])
    expect(detectionFormats([aas2])).toContain(aas2_6)
    expect(detectionFormats([aas2_0])).toEqual([aas2_0])
  })
})
