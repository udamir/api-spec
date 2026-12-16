import { describe, expect, it } from "vite-plus/test"
import type { LoaderIO } from "../../../src/config/io.ts"
import type { ConfigError } from "../../../src/config/errors.ts"
import { loadRuleset } from "../../../src/config/load.ts"
import { applySettings } from "../../../src/config/native/build.ts"
import type { Operation } from "../../../src/config/native/collect.ts"
import { applyPresetSetting, isPresetRule, withCatalogFormats } from "../../../src/config/native/presets.ts"
import type { Rule, Ruleset } from "../../../src/core/index.ts"
import { compilePreset, type PresetRule } from "../../../src/native/index.ts"
import { buildCatalog } from "../../../src/native/catalog/registry.ts"
import { infoDescription } from "../../native/support/fixtures.ts"

const memory = (files: Readonly<Record<string, string>>): Partial<LoaderIO> => ({
  readFile: (file) =>
    files[file] === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(files[file] ?? ""),
  listDirectory: () => Promise.resolve(undefined),
})

const load = (config: string, options: Parameters<typeof loadRuleset>[1] = {}) =>
  loadRuleset("/p/aspec-lint.yaml", { io: memory({ "/p/aspec-lint.yaml": config }), ...options })

const errors = async (config: string): Promise<string[]> => {
  try {
    await load(config)
  } catch (error) {
    if (!(error instanceof AggregateError)) throw error
    return error.errors.map((item: ConfigError) => item.message)
  }
  return []
}

const enabled = (ruleset: Ruleset): string[] =>
  Object.values(ruleset.rules)
    .filter((rule) => rule.enabled !== false)
    .map((rule) => rule.name)

const preset = (): Record<string, Rule> => ({
  ...compilePreset(buildCatalog([infoDescription]), "all").rules,
})

const place = { context: { source: "/p/aspec-lint.yaml", locate: () => undefined }, path: ["rules", "x"] }

const set = (name: string, value: unknown, options?: Readonly<Record<string, unknown>>): Operation => ({
  kind: "set",
  name,
  value,
  place,
  ...(options === undefined ? {} : { options }),
})

describe("aspec-lint.yaml extending the native presets", () => {
  it("compiles aspec:* presets from the native catalog", async () => {
    const recommended = (await load("extends: aspec:recommended\n")).ruleset.rules
    expect(recommended["operation-summary"]).toMatchObject({ code: "operation-summary", severity: 1 })
    expect(recommended["operation-id-url-safe"]).toBeUndefined()
    expect((await load("extends: aspec:all\n")).ruleset.rules["operation-id-url-safe"]).toBeDefined()
    expect(Object.keys((await load("extends: aspec:security\n")).ruleset.rules)).toContain("server-url-https")
    expect(Object.keys((await load("extends: aspec:spec\n")).ruleset.rules)).not.toContain("operation-summary")
  })

  it("takes the extends modes, and changes a preset's rules by id", async () => {
    expect(enabled((await load("extends: [[aspec:recommended, off]]\n")).ruleset)).toEqual([])
    const loaded = await load(
      "extends: aspec:recommended\nrules:\n  operation-summary: off\n  info-description: error\n",
    )
    expect(loaded.ruleset.rules["operation-summary"]?.enabled).toBe(false)
    // every spec of an id takes its setting
    expect(loaded.ruleset.rules["info-description"]).toMatchObject({ severity: 0, enabled: true })
    expect(loaded.ruleset.rules["info-description#2"]).toMatchObject({ severity: 0, enabled: true })
  })

  it("rejects unknown built-in names", async () => {
    expect(await errors("extends: aspec:nothing\n")).toEqual(['#/extends: unknown built-in ruleset "aspec:nothing"'])
    expect(await errors("extends: aspec:protoapi\n")).toEqual(['#/extends: unknown built-in ruleset "aspec:protoapi"'])
  })
})

describe("catalog rules outside the extended presets", () => {
  it("adds the rules settings name, enabled at their setting", async () => {
    const loaded = await load(
      "extends: aspec:recommended\nrules:\n  operation-id-url-safe: error\n  import-not-public: warn\n  info-contact: off\n",
    )
    expect(loaded.ruleset.rules["operation-id-url-safe"]).toMatchObject({ severity: 0, enabled: true })
    expect(loaded.ruleset.rules["import-not-public"]).toMatchObject({ severity: 1, enabled: true })
    expect(loaded.ruleset.rules["info-contact"]?.enabled).toBe(false)
    const alone = await load("rules:\n  argument-name-camel: { severity: error, options: {} }\n")
    expect(alone.ruleset.rules["argument-name-camel"]).toMatchObject({ severity: 0, enabled: true })
  })

  it("adds a rule only scoped settings name disabled, enabled for their documents", async () => {
    const loaded = await load(`rules:
  info-description: error
apis:
  - name: legacy
    entry: legacy.yaml
    rules: { operation-id-url-safe: warn, info-description: off }
overrides:
  - files: ["**/x.yaml"]
    rules: { info-description: hint }
`)
    expect(loaded.ruleset.rules["operation-id-url-safe"]?.enabled).toBe(false)
    expect(loaded.ruleset.rules["info-description"]).toMatchObject({ severity: 0, enabled: true })
    const legacy = loaded.forSource("/p/legacy.yaml").rules
    expect(legacy["operation-id-url-safe"]).toMatchObject({ severity: 1, enabled: true })
    expect(legacy["info-description"]?.enabled).toBe(false)
    expect(loaded.forSource("/p/a/x.yaml").rules["info-description"]?.severity).toBe(3)
  })

  it("checks the options of added rules, top-level and scoped", async () => {
    expect(
      await errors(
        "rules:\n  operation-id-url-safe: { severity: error, options: { nope: 1 } }\noverrides:\n  - files: ['*.yaml']\n    rules: { path-segment-casing: { severity: warn, options: { nope: 1 } } }\n",
      ),
    ).toEqual([
      '#/rules/operation-id-url-safe: "operation-id-url-safe" options: "nope" is not an option of this rule',
      '#/overrides/0/rules/path-segment-casing: "path-segment-casing" options: "nope" is not an option of this rule',
    ])
  })

  it("leaves settings no catalog rule takes to the extended tools, else rejects them", async () => {
    expect(await errors("rules:\n  operation-id-url-safe: error\n  nope: off\n")).toEqual([
      '#/rules/nope: unknown rule "nope"',
    ])
    expect(await errors("rules:\n  nope: off\n")).toEqual(['#/rules/nope: unknown rule "nope"'])
  })
})

describe("settings of preset rules", () => {
  it("applies options alone to a rule no setting changed", () => {
    const rules = preset()
    applySettings(rules, [set("info-description-sample", undefined, { allowEmpty: true })], [], [])
    expect(rules["info-description-sample"]).toMatchObject({ severity: 1, options: { allowEmpty: true } })
    expect(rules["info-description-sample"]?.enabled).toBeUndefined()
  })

  it("changes severity and options by id, keeping a severity across an options-only setting", () => {
    const rules = preset()
    const found: ConfigError[] = []
    const operations = [
      set("info-description-sample", "error"),
      set("info-description-sample", undefined, { allowEmpty: true }),
    ]
    applySettings(rules, operations, found, [])
    expect(found).toEqual([])
    expect(rules["info-description-sample"]).toMatchObject({
      severity: 0,
      enabled: true,
      options: { allowEmpty: true },
    })
    applySettings(rules, [set("info-description-sample", "off")], found, [])
    expect(rules["info-description-sample"]?.enabled).toBe(false)
    applySettings(rules, [set("info-description-sample", undefined, { allowEmpty: false })], found, [])
    expect(rules["info-description-sample"]).toMatchObject({ enabled: false, options: { allowEmpty: false } })
  })

  it("reports bad options at the setting and keeps the rule", () => {
    const rules = preset()
    const found: ConfigError[] = []
    applySettings(rules, [set("info-description-sample", "warn", { other: 1 })], found, [])
    expect(found.map((error) => error.message)).toEqual([
      '#/rules/x: "info-description-sample" options: "other" is not an option of this rule',
    ])
    expect(rules["info-description-sample"]).toMatchObject({ severity: 1, options: { allowEmpty: false } })
  })

  it("tells preset rules from other rules", () => {
    const rule = preset()["info-description-sample"] as PresetRule
    expect(isPresetRule(rule)).toBe(true)
    const { withOptions: _withOptions, ...plain } = rule
    expect(isPresetRule(plain)).toBe(false)
    const found: ConfigError[] = []
    expect(applyPresetSetting(rule, set("info-description-sample", undefined) as never, found)).toBe(rule)
  })

  it("adds the formats of preset rules after the given ones, each once", () => {
    const rule = preset()["info-description-sample"] as PresetRule
    const [first] = rule.formats ?? []
    const { withOptions: _withOptions, ...plain } = rule
    const formats = withCatalogFormats(first === undefined ? [] : [first], {
      a: rule,
      b: { ...rule, formats: null },
      c: { ...plain, formats: ["x"] } as never,
    })
    expect(formats).toEqual(rule.formats)
  })
})
