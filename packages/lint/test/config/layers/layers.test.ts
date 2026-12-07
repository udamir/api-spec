// Layers of configuration files merged and compiled (design 14 §14.5, D-55): vendor files found together, the
// implementation of each cell by the layer that won it, custom rules, notes, overrides per document, `config print`.

import type { Rule } from "../../../src/core/index.ts"
import { loadCatalog, type Catalog, type ImplementationProvider } from "../../../src/rules/index.ts"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import type { LoaderIO } from "../../../src/config/io.ts"
import { describeConfiguration, loadRuleset, loadVendorFiles } from "../../../src/config/load.ts"
import { compileMerged, conflictNote } from "../../../src/config/layers/compile.ts"
import { LayeredRuleset } from "../../../src/config/layers/loaded.ts"
import type { MergedCell } from "../../../src/config/layers/types.ts"

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

const memory = (files: Readonly<Record<string, string>>): Partial<LoaderIO> => ({
  readFile: (file) => {
    const text = files[file]
    return text === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(text)
  },
  listDirectory: () => Promise.resolve(undefined),
})

const SPECTRAL = `extends: spectral:oas
rules:
  info-contact: off
  my-rule:
    given: $.info
    then: { field: title, function: truthy }
overrides:
  - files: ["legacy/**"]
    rules:
      operation-tags: error
`

const REDOCLY = `extends: [recommended]
rules:
  info-contact: error
  tag-description: error
apis:
  main:
    root: legacy/api.yaml
    rules:
      operation-description: warn
`

const FILES = { "/p/.spectral.yaml": SPECTRAL, "/p/redocly.yaml": REDOCLY }

const vendors = (implementations: readonly ImplementationProvider[] = []) =>
  loadVendorFiles(["/p/.spectral.yaml", "/p/redocly.yaml"], { io: memory(FILES), catalog, implementations })

const cellOf = (merged: readonly MergedCell[], rule: string, version = "oas3_1") =>
  merged.find((item) => item.cell.rule === rule && item.cell.version === version)

const nativeRule = (request: Parameters<ImplementationProvider>[0]): Rule => ({
  type: "native",
  name: request.rule.id,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: null,
  on: [],
  needs: "raw",
  options: {},
  families: null,
})

const provider: ImplementationProvider = (request) =>
  request.setting.profile === "native" && request.rule.id === "operation-tags"
    ? [{ rule: nativeRule(request), versions: request.versions }]
    : []

describe("vendor files found together", () => {
  it("merge without an order: explicit over preset, the native rule once where they disagree", async () => {
    const loaded = await vendors()
    expect(loaded).toBeInstanceOf(LayeredRuleset)
    if (!(loaded instanceof LayeredRuleset)) return
    expect(loaded.ordered).toBe(false)
    expect(loaded.files).toEqual(["/p/.spectral.yaml", "/p/redocly.yaml"])
    expect(cellOf(loaded.merged, "info-contact")?.decision).toBe("native")
    expect(cellOf(loaded.merged, "info-contact")?.winner).toMatchObject({
      severity: 0,
      enabled: true,
      profile: "native",
    })
    expect(cellOf(loaded.merged, "tag-description")?.decision).toBe("explicit")
    expect(cellOf(loaded.merged, "tag-description")?.winner.origin.layer).toBe("/p/redocly.yaml")
    expect(cellOf(loaded.merged, "info-description")?.decision).toBe("single")
    expect(
      loaded.notes.some((note) => note.includes("rules are set differently by .spectral.yaml, redocly.yaml")),
    ).toBe(true)
    expect(loaded.notes.some((note) => note.includes("have no implementation yet"))).toBe(true)
  })

  it("run each cell with the IR rule of the layer that won it, custom rules under their own names", async () => {
    const loaded = await vendors()
    const spectral = await loadRuleset("/p/.spectral.yaml", { io: memory(FILES) })
    const description = loaded.ruleset.rules["info-description"]
    expect(description?.code).toBe("info-description")
    expect(description?.type === "spectral" && description.given).toEqual(
      spectral.ruleset.rules["info-description"]?.type === "spectral" &&
        spectral.ruleset.rules["info-description"].given,
    )
    expect(loaded.ruleset.rules["my-rule"]).toEqual(spectral.ruleset.rules["my-rule"])
    expect(loaded.ruleset.rules["info-contact"]).toBeUndefined()
  })

  it("apply overrides and APIs per document", async () => {
    const loaded = await vendors()
    expect(loaded.hasOverrides).toBe(true)
    const legacy = loaded.forSource("/p/legacy/api.yaml", [])
    expect(loaded.forSource("/p/legacy/api.yaml", [])).toBe(legacy)
    expect(legacy.rules["operation-tags"]?.severity).toBe(0)
    expect(loaded.forSource("/p/other.yaml", []).rules["operation-tags"]).toBeUndefined()
    expect(loaded.forSource(null)).toBe(loaded.ruleset)
    expect(loaded.forProto?.(loaded.ruleset, null)).toBe(loaded.ruleset)
  })

  it("use further implementations and give the native rule the ids the files wrote", async () => {
    const loaded = await vendors([provider])
    expect(loaded.ruleset.rules["operation-tags"]?.aliases).toEqual(["operation-tag-defined"])
    expect(loaded.ruleset.rules["operation-tags"]?.severity).toBe(1)
  })

  it("apply --compat to the merged cells", async () => {
    const loaded = await loadVendorFiles(["/p/.spectral.yaml", "/p/redocly.yaml"], {
      io: memory(FILES),
      catalog,
      compat: "spectral",
    })
    expect(loaded.ruleset.rules["info-description"]?.code).toBe("info-description")
    expect(loaded.notes?.some((note) => note.includes("has no spectral implementation"))).toBe(true)
  })

  it("read remote configurations from allowed hosts, and load a redocly.yaml alone as one layer", async () => {
    const io = {
      ...memory({ ...FILES, "/p/r/redocly.yaml": "extends: [https://example.com/r.yaml]\n" }),
      fetchText: () => Promise.resolve({ text: "rules: { info-contact: warn }\n", contentType: null }),
    }
    const both = await loadVendorFiles(["/p/.spectral.yaml", "/p/r/redocly.yaml"], { io, catalog, allowRemote: true })
    expect(both.files).toContain("https://example.com/r.yaml")
    const alone = await loadRuleset("/p/r/redocly.yaml", { io, catalog, allowRemote: true, compat: "redocly" })
    expect(alone).toBeInstanceOf(LayeredRuleset)
    // Redocly's diagnostics: no incompatible-value parser diagnostic, no invalid-ref (D-54)
    expect(alone.ruleset.parserOptions).toEqual({ duplicateKeys: 0, incompatibleValues: -1 })
    expect(alone.ruleset.diagnostics).toBe("redocly")
    // the native implementations are the default: Redocly's info-contact runs natively
    expect(alone.notes).toEqual([])
    expect(alone.ruleset.rules["info-contact"]).toMatchObject({ type: "native", code: "info-contact" })
  })

  it("load a redocly.yaml with the default options", async () => {
    const loaded = await loadRuleset("/p/redocly.yaml", { io: memory(FILES), catalog, implementations: [] })
    expect(loaded.files).toEqual(["/p/redocly.yaml"])
  })

  it("load one file as it is", async () => {
    const one = await loadVendorFiles(["/p/.spectral.yaml"], { io: memory(FILES) })
    expect(one).not.toBeInstanceOf(LayeredRuleset)
  })
})

describe("compileMerged", () => {
  it("summarizes conflicts in one note, and takes default parser options", () => {
    const many = ["a", "b", "c", "d", "e", "f"].map((rule): MergedCell => ({
      cell: { rule, version: "oas2", facet: null },
      winner: {} as MergedCell["winner"],
      decision: "native",
      settings: [{ layer: "/x/one.yaml", setting: {} as MergedCell["winner"] }],
    }))
    expect(conflictNote(many)).toBe(
      "6 rules are set differently by one.yaml (a, b, c, d, e and 1 more): see `aspec lint config print`",
    )
    expect(conflictNote([])).toBeUndefined()
    const empty = compileMerged({ catalog, views: [], ordered: true, builtins: {}, implementations: [] })
    expect(empty.ruleset.parserOptions).toEqual({ duplicateKeys: 0, incompatibleValues: 0 })
    expect(empty.notes).toEqual([])
  })
})

describe("describeConfiguration", () => {
  it("shows merged configurations, single Spectral rulesets and native configurations", async () => {
    const merged = await describeConfiguration(await vendors(), { catalog })
    expect(merged.ordered).toBe(false)
    expect(merged.layers).toEqual([
      { file: "/p/.spectral.yaml", dialect: "spectral" },
      { file: "/p/redocly.yaml", dialect: "redocly" },
    ])
    const contact = merged.rules.find((rule) => rule.rule === "info-contact" && rule.versions.includes("oas3_1"))
    expect(contact).toMatchObject({
      decision: "native",
      winner: { severity: "error", enabled: true, profile: "native" },
    })
    expect(contact?.settings.map(({ layer, severity }) => [layer, severity])).toEqual([
      ["/p/.spectral.yaml", "off"],
      ["/p/redocly.yaml", "error"],
    ])
    expect(merged.custom).toEqual([{ name: "my-rule", layer: "/p/.spectral.yaml" }])
    const spectral = await describeConfiguration(await loadRuleset("/p/.spectral.yaml", { io: memory(FILES) }))
    expect(spectral.layers).toEqual([{ file: "/p/.spectral.yaml", dialect: "spectral" }])
    expect(spectral.rules.find((rule) => rule.rule === "info-contact")?.winner.severity).toBe("off")
    const native = await describeConfiguration(
      await loadRuleset("/q/aspec-lint.yaml", {
        io: memory({
          "/q/aspec-lint.yaml": "rules:\n  r:\n    on: Operation\n    then: { property: description, defined: true }\n",
        }),
      }),
      { catalog },
    )
    expect(native).toMatchObject({
      layers: [{ file: "/q/aspec-lint.yaml", dialect: "native" }],
      custom: [{ name: "r" }],
    })
    const compiled = await describeConfiguration(
      {
        source: null,
        files: [],
        hasOverrides: false,
        ruleset: (await vendors()).ruleset,
        forSource: () => null as never,
      },
      { catalog },
    )
    expect(compiled.layers[0]?.file).toBe("<ruleset>")
  })
})
