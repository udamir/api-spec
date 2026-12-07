/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions and IR rules have a `then` member */
// The parts of `aspec lint migrate` on their own: rendering, paths, per-document rule ids, the differences of a native
// rule, and the native mapping over a synthetic report and implementations.

import type { SpectralRule } from "../../../src/core/index.ts"
import type { CatalogRule, ImplementationProvider } from "../../../src/rules/index.ts"
import type { NativeRuleImplementation } from "../../../src/rules/native/index.ts"
import { describe, expect, it } from "vite-plus/test"
import type { ReportRule, ReportSetting } from "../../../src/config/layers/report.ts"
import { differencesOf } from "../../../src/config/migration/differences.ts"
import { customFunctions, nativeMigrations, type NativeContext } from "../../../src/config/migration/native.ts"
import { importEntry, relativePath } from "../../../src/config/migration/paths.ts"
import { renderConfig } from "../../../src/config/migration/render.ts"
import { scopedNames } from "../../../src/config/migration/scoped.ts"
import type { RuleMigration } from "../../../src/config/migration/types.ts"

/** The reason a rule stays with the vendor, the setting or differences of a rule set natively (else undefined). */
const reasonOf = (rule: RuleMigration | undefined): string | undefined =>
  rule?.native === false ? rule.reason : undefined
const settingOf = (rule: RuleMigration | undefined): unknown => (rule?.native === true ? rule.setting : undefined)

describe("renderConfig", () => {
  it("writes lists and maps in block style, nested values in flow style, quoting what YAML would read otherwise", () => {
    const text = renderConfig(
      {
        import: [".spectral.yaml", { file: "my rules.yaml", dialect: "vacuum" }],
        rules: { "no-$ref-siblings": "error", on: "warn", r: { severity: "warn", options: { scope: "root" } } },
        ignoreFiles: ["1.0", "x: y", "trailing "],
      },
      ["header"],
    )
    expect(text).toBe(
      [
        "# header",
        "import:",
        "  - .spectral.yaml",
        "  - { file: my rules.yaml, dialect: vacuum }",
        "rules:",
        '  "no-$ref-siblings": error',
        '  "on": warn',
        '  r: { severity: warn, options: {"scope":"root"} }',
        "ignoreFiles:",
        '  - "1.0"',
        '  - "x: y"',
        '  - "trailing "',
        "",
      ].join("\n"),
    )
  })
})

describe("paths", () => {
  it("writes files relative to the configuration, URLs as they are, and import entries by name or with a dialect", () => {
    expect(relativePath("/p", "/p/a/b.yaml")).toBe("a/b.yaml")
    expect(relativePath("/p", "https://x.test/r.yaml")).toBe("https://x.test/r.yaml")
    expect(importEntry({ file: "/p/redocly.yaml", dialect: "redocly" }, "/p")).toBe("redocly.yaml")
    expect(importEntry({ file: "/p/r.yaml", dialect: "vacuum" }, "/p")).toEqual({ file: "r.yaml", dialect: "vacuum" })
  })
})

const io = (text: string) => ({ readFile: () => Promise.resolve(text) }) as never

describe("scopedNames", () => {
  it("reads Spectral's overrides and except, Redocly's apis, and counts every rule of what it cannot read", async () => {
    const spectral = { file: "/p/.spectral.yaml", dialect: "spectral" } as const
    const yaml = "overrides:\n  - files: [a]\n    rules: { r1: off }\n  - 1\nexcept:\n  'a.yaml#/x': [r2]\n  b: 1\n"
    expect(await scopedNames(spectral, true, io(yaml))).toEqual(new Set(["r1", "r2"]))
    expect(await scopedNames(spectral, false, io(""))).toEqual(new Set())
    expect(await scopedNames({ file: "/p/r.js", dialect: "spectral" }, true, io(""))).toBe("all")
    const redocly = { file: "/p/redocly.yaml", dialect: "redocly" } as const
    const apis = "apis:\n  a:\n    rules: { r1: warn }\n    oas3_0Rules: { r2: off }\n    root: x.yaml\n  b: 1\n"
    expect(await scopedNames(redocly, true, io(apis))).toEqual(new Set(["r1", "r2"]))
    expect(await scopedNames({ file: "/p/r.json", dialect: "redocly" }, true, io("[1]"))).toEqual(new Set())
  })
})

const rule = (overrides: Partial<CatalogRule> = {}): CatalogRule => ({
  id: "r",
  families: ["oas"],
  versions: ["oas2", "oas3_0", "async2", "proto"],
  category: "c",
  summary: "s",
  status: "core",
  pack: null,
  aliases: [
    { vendor: "spectral", id: "v-r", versions: ["oas3_0"], facets: null, composite: false, match: "partial" },
    { vendor: "vacuum", id: "r", versions: ["oas3_0"], facets: null, composite: false, match: "same" },
  ],
  facets: [],
  vendorFacets: [{ name: "x-webhooks", vendor: "redocly", versions: ["oas3_0"], summary: "s" }],
  native: { behaviour: "redocly", severity: "warn", recommended: true },
  implementations: { spectral: true, native: "write" },
  options: null,
  pins: "spectral {scope: root}",
  categories: [],
  note: null,
  ...overrides,
})

const implementation = (families?: NativeRuleImplementation["families"]): NativeRuleImplementation => ({
  profiles: ["native"],
  ...(families === undefined ? {} : { families }),
  defaults: { scope: "all" },
  pins: { spectral: { scope: "root" } },
  create: () => {
    throw new Error("not built")
  },
})

describe("differencesOf", () => {
  const base = { rule: rule(), vendorIds: ["v-r"], dialect: "spectral" as const, versions: ["oas3_0" as const] }
  it("lists the result code, message, kept options, match and versions the native rule also checks", () => {
    expect(
      differencesOf({ ...base, options: { scope: "root" }, implementations: [implementation(["openapi"])] }),
    ).toEqual([
      "result code r (was v-r)",
      "message in aspec lint's wording",
      'options {"scope":"root"} keep spectral\'s behaviour (native: {"scope":"all"})',
      "check: partial match of spectral's rule (spectral {scope: root})",
      "also checks oas2",
    ])
  })

  it("names the behaviour without options, vacuum's locations, and every version without families", () => {
    const lines = differencesOf({
      ...base,
      dialect: "vacuum",
      vendorIds: ["r"],
      options: {},
      implementations: [implementation()],
    })
    expect(lines).toEqual([
      "behaviour: the native rule follows redocly",
      "location: a missing member is reported at the member (vacuum: at the OpenAPI object that lacks it)",
      "also checks oas2, async2, proto",
    ])
    const plain = rule({ native: null, pins: null, aliases: [], versions: ["oas3_0"] })
    expect(differencesOf({ ...base, rule: plain, options: {}, implementations: [] })).toEqual([
      "result code r (was v-r)",
      "message in aspec lint's wording",
    ])
    const option = { ...implementation(), defaults: {} }
    expect(differencesOf({ ...base, rule: plain, options: { a: 1 }, implementations: [option] })[2]).toBe(
      'options {"a":1} keep spectral\'s behaviour (native: {"a":null})',
    )
  })
})

const setting = (overrides: Partial<ReportSetting> = {}): ReportSetting => ({
  layer: "/p/.spectral.yaml",
  enabled: true,
  severity: "warn",
  id: "v-r",
  profile: "spectral",
  strength: "preset",
  options: {},
  ...overrides,
})

const item = (
  versions: ReportRule["versions"],
  winner = setting(),
  overrides: Partial<ReportRule> = {},
): ReportRule => ({
  rule: "r",
  versions,
  facet: null,
  decision: "single",
  winner,
  settings: [winner],
  ...overrides,
})

const context = (
  providers: readonly ImplementationProvider[],
  overrides: Partial<NativeContext> = {},
): NativeContext => ({
  rules: new Map([["r", rule()]]),
  providers,
  registry: { r: [implementation()] },
  dialects: new Map([["/p/.spectral.yaml", "spectral"]]),
  redefined: () => false,
  scoped: () => false,
  ...overrides,
})

const covering =
  (versions: readonly ("oas3_0" | "oas3_1")[]): ImplementationProvider =>
  () => [{ rule: {} as never, versions }]

const throwing: ImplementationProvider = () => {
  throw new Error("invalid options")
}

const thrown: ImplementationProvider = () => {
  throw "text" as unknown as Error
}

describe("nativeMigrations", () => {
  it("sets a rule natively with the vendor's pins, or says why not", () => {
    const [native] = nativeMigrations(context([covering(["oas3_0"])]), [item(["oas3_0"])])
    expect(native).toMatchObject({ native: true, setting: { severity: "warn", options: { scope: "root" } } })
    const off = nativeMigrations(context([covering(["oas3_0"])]), [item(["oas3_0"], setting({ severity: "off" }))])
    expect(settingOf(off[0])).toEqual({ severity: "warn", options: { scope: "root" } })
    const partial = nativeMigrations(context([covering(["oas3_0"])]), [item(["oas3_0", "oas3_1"])])
    expect(reasonOf(partial[0])).toBe("no native implementation for oas3_1")
    expect(reasonOf(nativeMigrations(context([throwing]), [item(["oas3_0"])])[0])).toBe("invalid options")
    expect(reasonOf(nativeMigrations(context([thrown]), [item(["oas3_0"])])[0])).toBe("text")
  })

  it("runs a D-55 conflict natively, and skips rules outside the catalog, of no known file, or not enabled", () => {
    const conflict = item(["oas3_0"], setting(), { decision: "native" })
    const conflicting = nativeMigrations(context([covering(["oas3_0", "oas3_1"])]), [
      conflict,
      item(["oas3_1"], setting({ severity: "error" })),
    ])
    expect(conflicting[0]?.native).toBe(true)
    expect(nativeMigrations(context([]), [{ ...item(["oas3_0"]), rule: "unknown" }])).toEqual([])
    expect(nativeMigrations(context([]), [item(["oas3_0"], setting({ layer: "/elsewhere" }))])).toEqual([])
    expect(nativeMigrations(context([]), [item(["oas3_0"], setting({ enabled: false }))])).toEqual([])
    const unregistered = nativeMigrations(context([covering(["oas3_0"])], { registry: {} }), [item(["oas3_0"])])
    expect(settingOf(unregistered[0])).toEqual({ severity: "warn" })
  })

  it("leaves a rule whose only enabled cells are a vendor facet to the vendor", () => {
    const facet = item(["oas3_0"], setting({ id: "operation-summary" }), { facet: "x-webhooks" })
    const [left] = nativeMigrations(context([]), [facet, item(["oas3_1"], setting({ enabled: false }))])
    expect(reasonOf(left)).toBe("also checks x-webhooks, which only spectral checks (vendor-specific behaviour)")
  })
})

const spectralRule = (names: readonly string[]): SpectralRule =>
  ({ then: names.map((functionName) => ({ functionName })) }) as unknown as SpectralRule

describe("customFunctions", () => {
  it("names the written functions that are not core functions, else the functions' own names", () => {
    const core = new Set(["truthy"])
    expect(customFunctions(spectralRule(["", "truthy"]), core)).toEqual(["anonymous function"])
    const written = { then: [{ function: "mine" }, { function: "truthy" }, { field: "x" }] }
    expect(customFunctions(spectralRule(["x"]), core, written)).toEqual(["mine"])
    expect(customFunctions(spectralRule(["own"]), core, { then: { function: "truthy" } })).toEqual([])
    expect(customFunctions(spectralRule(["own"]), core, 1)).toEqual(["own"])
  })
})
