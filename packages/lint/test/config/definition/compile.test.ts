/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
import { createRequire } from "node:module"
import type { Format, Rule, Ruleset, SpectralRule } from "../../../src/core/index.ts"
import { coreFunctions } from "../../../src/rules/functions.ts"
import { oas2, oas3, oas3_0, oas3_1 } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { compileRuleset, CompiledInput } from "../../../src/config/definition/compile.ts"

const require = createRequire(import.meta.url)

interface SpectralRuleState {
  enabled: boolean
  severity: number
  recommended: boolean
  formats: Set<{ displayName: string }> | null
  documentationUrl: string | null
  given: string[]
  getGivenForFormats(formats: Set<unknown> | null): string[]
}

interface SpectralRuleset {
  rules: Record<string, SpectralRuleState>
  formats: Set<{ displayName: string }>
  parserOptions: { duplicateKeys: unknown; incompatibleValues: unknown }
  fromSource(source: string | null): SpectralRuleset
}

const core = require("@stoplight/spectral-core") as {
  Ruleset: new (definition: unknown, context?: unknown) => SpectralRuleset
  getDiagnosticSeverity(value: unknown): number
}
const spectralFormats = require("@stoplight/spectral-formats") as Record<string, Format>
const spectralFunctions = require("@stoplight/spectral-functions") as Record<string, unknown>

const OURS = new Map<unknown, unknown>([
  [coreFunctions["truthy"], spectralFunctions["truthy"]],
  [coreFunctions["falsy"], spectralFunctions["falsy"]],
  [oas2, spectralFormats["oas2"]],
  [oas3, spectralFormats["oas3"]],
  [oas3_0, spectralFormats["oas3_0"]],
  [oas3_1, spectralFormats["oas3_1"]],
])

/** The same definition with Spectral's functions and formats (definitions shared by identity stay shared). */
const toSpectral = (value: unknown, seen = new Map<object, unknown>()): unknown => {
  if (OURS.has(value)) return OURS.get(value)
  if (typeof value !== "object" || value === null) return value
  const existing = seen.get(value)
  if (existing !== undefined) return existing
  const copy: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : {}
  seen.set(value, copy)
  for (const [key, item] of Object.entries(value)) Reflect.set(copy, key, toSpectral(item, seen))
  return copy
}

const names = (formats: Iterable<{ displayName: string }> | null): string[] | null =>
  formats === null ? null : [...formats].map((format) => format.displayName)

const expressions = (rule: Rule): string[] =>
  rule.type === "spectral" ? rule.given.flatMap((target) => [...target.expressions]) : []

const ourState = (ruleset: Ruleset): unknown =>
  Object.fromEntries(
    Object.values(ruleset.rules).map((rule) => [
      rule.name,
      {
        enabled: rule.enabled !== false,
        severity: rule.severity,
        recommended: rule.recommended,
        formats: names(rule.formats),
        documentationUrl: rule.documentationUrl,
        given: expressions(rule),
      },
    ]),
  )

const spectralState = (ruleset: SpectralRuleset): unknown =>
  Object.fromEntries(
    Object.entries(ruleset.rules).map(([name, rule]) => [
      name,
      {
        enabled: rule.enabled,
        severity: rule.severity,
        recommended: rule.recommended,
        formats: names(rule.formats),
        documentationUrl: rule.documentationUrl,
        given: rule.getGivenForFormats(null),
      },
    ]),
  )

const t = { function: coreFunctions["truthy"] }
const rule = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ given: "$", then: t, ...extra })

const base = { rules: { a: rule(), b: rule({ recommended: false, severity: "error" }), c: rule({ severity: "hint" }) } }
const nested = { extends: [[base, "all"]], rules: { d: rule({ recommended: false }) } }
const withFormats = { formats: [oas2], rules: { f1: rule(), f2: rule({ formats: [oas3] }) } }

const SCENARIOS: Readonly<Record<string, unknown>> = {
  "plain rules": base,
  "extends recommended": { extends: base, rules: {} },
  "extends all": { extends: [[base, "all"]], rules: {} },
  "extends off": { extends: [[base, "off"]], rules: { a: true } },
  "extends off with a severity": { extends: [[base, "off"]], rules: { a: "error", c: "off" } },
  "extends recommended tuple": { extends: [[base, "recommended"]] },
  "nested explicit modes": { extends: [[nested, "off"]], rules: { b: true } },
  "nested string extension": { extends: [nested] },
  "rule merged as an object": { extends: base, rules: { a: { given: "$.x", then: t, severity: "warn" } } },
  "rule merged with other members": {
    extends: base,
    rules: {
      a: {
        given: "$",
        then: t,
        type: "style",
        tags: ["x"],
        recommended: false,
        resolved: false,
        description: "d",
        formats: [oas2],
      },
    },
  },
  "rule with undefined formats": { rules: { u: rule({ formats: undefined }) } },
  "rule disabled with false": { extends: base, rules: { a: false, c: "hint" } },
  "documentation url": {
    documentationUrl: "https://example.com/doc",
    extends: base,
    rules: { a: "error", own: rule() },
  },
  "documentation url kept": {
    documentationUrl: "https://example.com/doc",
    rules: { own: rule({ documentationUrl: "https://example.org/z" }) },
  },
  "formats inherited": { extends: withFormats, rules: { f1: "error", f2: "error" } },
  "formats of the ruleset": { formats: [oas3_0], rules: { own: rule(), typed: rule({ formats: [oas3_1] }) } },
  aliases: {
    aliases: { Info: ["$.info"], Both: ["#Info.title", "$.x"] },
    rules: { r: rule({ given: ["#Both", "$.y"] }) },
  },
  "duplicate extension": { extends: [base, [base, "all"]] },
  "parser options": { rules: { a: rule() }, parserOptions: { duplicateKeys: "warn", incompatibleValues: 2 } },
}

describe("compileRuleset (differential with spectral-core's Ruleset)", () => {
  it.each(Object.entries(SCENARIOS))("%s", (_name, definition) => {
    const spectral = new core.Ruleset(toSpectral(definition), { severity: "recommended" })
    const ours = compileRuleset(definition).ruleset
    expect(ourState(ours)).toEqual(spectralState(spectral))
    expect(names(ours.formats)).toEqual(names(spectral.formats))
    expect(ours.parserOptions).toEqual({
      duplicateKeys: core.getDiagnosticSeverity(spectral.parserOptions.duplicateKeys),
      incompatibleValues: core.getDiagnosticSeverity(spectral.parserOptions.incompatibleValues),
    })
  })

  it("skips a definition that extends itself", () => {
    const self: Record<string, unknown> = { rules: { a: rule() } }
    self["extends"] = [self]
    expect(Object.keys(compileRuleset(self).ruleset.rules)).toEqual(["a"])
  })

  it("throws for a rule that extends no rule", () => {
    expect(() => compileRuleset({ rules: { nope: "error" } })).toThrow('Cannot extend non-existing rule: "nope"')
    expect(() => compileRuleset({ rules: { nope: true } })).toThrow('Cannot extend non-existing rule: "nope"')
  })
})

const ir = (rules: Rule[], formats: Format[] = []): Ruleset => ({
  rules: Object.fromEntries(rules.map((r) => [r.name, r])),
  formats,
  parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
  locationOverrides: [],
})

const spectralRule = (name: string, extra: Partial<SpectralRule> = {}): SpectralRule => ({
  type: "spectral",
  name,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: [oas3],
  documentationUrl: `https://example.com#${name}`,
  given: [
    { formats: [oas3_1], expressions: ["$.a"] },
    { formats: null, expressions: ["$.b"] },
  ],
  // oxlint-disable-next-line unicorn/no-thenable -- the IR's `then`
  then: [{ function: coreFunctions["truthy"] ?? (() => undefined), functionName: "truthy" }],
  resolved: true,
  ...extra,
})

describe("compileRuleset with compiled (built-in) rulesets", () => {
  const builtin = new CompiledInput(
    ir(
      [
        spectralRule("one"),
        spectralRule("two", { recommended: false }),
        {
          ...spectralRule("native"),
          type: "native",
          on: ["Operation"],
          needs: "raw",
          options: {},
          families: null,
        },
      ],
      [oas3],
    ),
    "spectral:test",
  )

  it("keeps the given targets and applies the extends mode", () => {
    const ruleset = compileRuleset({ extends: [[builtin, "recommended"]], rules: { two: "error" } }).ruleset
    expect((ruleset.rules["one"] as SpectralRule).given).toEqual(
      builtin.ruleset.rules["one"]?.type === "spectral" ? builtin.ruleset.rules["one"].given : [],
    )
    expect(ruleset.rules["two"]).toMatchObject({ enabled: true, severity: 0 })
    expect(ruleset.formats).toEqual([oas3])
  })

  it("enables a native rule named by a location override", () => {
    const loaded = compileRuleset(
      { extends: [[builtin, "off"]], overrides: [{ files: ["a.yaml#/x"], rules: { native: "error" } }] },
      { source: "/r/ruleset.yaml" },
    )
    expect(loaded.forSource("/r/a.yaml").rules["native"]).toMatchObject({ type: "native", enabled: true })
  })

  it("replaces the targets when a definition sets `given`, and keeps native rules native", () => {
    const ruleset = compileRuleset({
      extends: [[builtin, "all"]],
      rules: {
        one: { given: "$.c", then: t },
        native: { given: "$", then: t, description: "changed", severity: "hint" },
      },
    }).ruleset
    expect((ruleset.rules["one"] as SpectralRule).given).toEqual([{ formats: null, expressions: ["$.c"] }])
    expect(ruleset.rules["native"]).toMatchObject({
      type: "native",
      description: "changed",
      severity: 3,
      enabled: true,
    })
  })
})

const custom = () => ({ given: "$", then: { function: coreFunctions["truthy"] } })

describe("explicitRules", () => {
  it("names the definition's own rules and those of the overrides matching a document", () => {
    const loaded = compileRuleset(
      {
        rules: { a: custom(), b: custom() },
        overrides: [
          { files: ["legacy/**"], rules: { c: custom() } },
          { files: ["other.yaml#/info"], rules: { a: "off" } },
        ],
      },
      { source: "/p/.spectral.yaml" },
    )
    expect([...(loaded.explicitRules?.("/p/legacy/x.yaml") ?? [])]).toEqual(["a", "b", "c"])
    expect([...(loaded.explicitRules?.("/p/x.yaml") ?? [])]).toEqual(["a", "b"])
    expect([...(loaded.explicitRules?.(null) ?? [])]).toEqual(["a", "b"])
    const memory = compileRuleset({ rules: { a: custom() }, overrides: [{ files: ["x"], rules: { a: "off" } }] })
    expect([...(memory.explicitRules?.("/p/x") ?? [])]).toEqual(["a"])
    expect([...(compileRuleset({ rules: {} }).explicitRules?.("/p/x") ?? [])]).toEqual([])
  })
})
