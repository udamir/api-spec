/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
import { createRequire } from "node:module"
import type { LocationOverride, Ruleset } from "../../../src/core/index.ts"
import { coreFunctions } from "../../../src/rules/functions.ts"
import { describe, expect, it } from "vite-plus/test"
import { compileRuleset } from "../../../src/config/definition/compile.ts"
import { globMatch } from "../../../src/config/definition/overrides.ts"

const require = createRequire(import.meta.url)

interface SpectralRule {
  enabled: boolean
  severity: number
  getSeverityForSource(source: string, path: readonly (string | number)[]): number
}
interface SpectralRuleset {
  rules: Record<string, SpectralRule>
  fromSource(source: string | null): SpectralRuleset
}
const core = require("@stoplight/spectral-core") as {
  Ruleset: new (definition: unknown, context?: unknown) => SpectralRuleset
}
const spectralFunctions = require("@stoplight/spectral-functions") as Record<string, unknown>

const ours = { function: coreFunctions["truthy"] }
const theirs = { function: spectralFunctions["truthy"] }

const definition = (then: unknown): Record<string, unknown> => ({
  rules: {
    a: { given: "$", then },
    b: { given: "$", then, recommended: false },
    c: { given: "$", then, severity: "info" },
    d: { given: "$", then, severity: "off" },
  },
  overrides: [
    { files: ["specs/**/*.yaml"], rules: { a: "error", b: true } },
    { files: ["legacy.yaml"], rules: { c: "off", e: { given: "$.x", then } } },
    { files: ["specs/**/*.yaml#/info", "specs/**/*.yaml#/paths/~1pets"], rules: { c: "hint", d: "warn" } },
    { files: ["specs/**/*.yaml#/info/title"], rules: { c: "error", unknown: "off" } },
    { files: ["other.yaml#/info", "*.yaml#/paths/{raw}"], rules: { a: "off" } },
    { files: ["#/info"], rules: { c: "error" } },
  ],
})

const RULESET = "/project/ruleset.yaml"
const SOURCES = ["/project/specs/a.yaml", "/project/legacy.yaml", "/project/other.yaml", "/elsewhere/x.json"]
const PATHS: readonly (readonly string[])[] = [
  [],
  ["info"],
  ["info", "title"],
  ["paths", "/pets"],
  ["paths", "{raw}"],
  ["x"],
]

/** The severity the engine gives a result of `rule` at `path` in `source` (the engine's `severityAt`). */
const severityAt = (ruleset: Ruleset, name: string, source: string, path: readonly string[]): number => {
  let severity: number = ruleset.rules[name]?.severity ?? -2
  let depth = -1
  for (const override of ruleset.locationOverrides as LocationOverride[]) {
    if (override.source !== source || override.path.length < depth) continue
    if (!override.path.every((segment, i) => String(segment) === path[i]) || override.path.length > path.length)
      continue
    const value = override.rules[name]
    if (value === undefined) continue
    severity = value
    depth = override.path.length
  }
  return severity
}

describe("forSource (differential with spectral-core's fromSource)", () => {
  const spectral = new core.Ruleset(definition(theirs), { severity: "recommended", source: RULESET })
  const loaded = compileRuleset(definition(ours), { source: RULESET })

  it.each(SOURCES)("%s", (source) => {
    const expected = spectral.fromSource(source)
    const actual = loaded.forSource(source)
    for (const [name, rule] of Object.entries(expected.rules)) {
      const ir = actual.rules[name]
      expect(ir?.enabled !== false).toBe(rule.enabled)
      expect(ir?.severity).toBe(rule.severity)
      for (const path of PATHS)
        expect([name, path, severityAt(actual, name, source, path)]).toEqual([
          name,
          path,
          rule.getSeverityForSource(source, path),
        ])
    }
    expect(Object.keys(actual.rules)).toEqual(Object.keys(expected.rules))
  })

  it("answers again from its cache", () => {
    expect(loaded.forSource("/project/specs/a.yaml")).toBe(loaded.forSource("/project/specs/a.yaml"))
    expect(loaded.forSource("/project/nothing.json")).toBe(loaded.ruleset)
    expect(loaded.hasOverrides).toBe(true)
  })

  it("adds location overrides for referenced documents the pattern matches", () => {
    const ruleset = loaded.forSource("/project/specs/a.yaml", ["/project/specs/common.yaml", "/project/lib.json"])
    expect(ruleset.locationOverrides.map((override) => override.source)).toContain("/project/specs/common.yaml")
    expect(ruleset.locationOverrides.map((override) => override.source)).not.toContain("/project/lib.json")
  })

  it("throws as Spectral does without a document or ruleset source", () => {
    expect(() => loaded.forSource(null)).toThrow("Document must have some source assigned")
    const anonymous = compileRuleset(definition(ours))
    expect(() => anonymous.forSource("/a.yaml")).toThrow("Ruleset must have some source assigned")
  })

  it("throws Spectral's error for a pointer override of a rule definition", () => {
    const invalid = compileRuleset({ rules: { a: { given: "$", then: ours } } }, { source: RULESET })
    const overrides = { overrides: [{ files: ["a.yaml#/x"], rules: { a: { given: "$", then: ours } } }] }
    expect(() =>
      compileRuleset({ ...overrides, rules: { a: { given: "$", then: ours } } }, { source: RULESET }),
    ).toThrow()
    expect(invalid.forSource("/project/a.yaml")).toBe(invalid.ruleset)
  })

  it("throws Spectral's error for pointer patterns mixed with plain ones", () => {
    const mixed = (rules: Record<string, unknown> | undefined): Record<string, unknown> => ({
      rules: { a: { given: "$", then: ours } },
      overrides: [{ files: ["a.yaml#/x", "b.yaml"], ...(rules === undefined ? { extends: [] } : { rules }) }],
    })
    const unknown = "Unknown error. The ruleset is presumably invalid."
    const forA = (rules: Record<string, unknown> | undefined) => () =>
      compileRuleset(mixed(rules), { source: RULESET }).forSource("/project/a.yaml")
    expect(forA({ a: { given: "$", then: ours } })).toThrow(unknown)
    expect(forA({ a: true })).toThrow(unknown)
    expect(forA(undefined)).toThrow(unknown)
    expect(
      compileRuleset(mixed({ a: "off" }), { source: RULESET }).forSource("/project/b.yaml").rules["a"]?.severity,
    ).toBe(-1)
  })

  it("keeps a ruleset without overrides for every source", () => {
    const plain = compileRuleset({ rules: { a: { given: "$", then: ours } } })
    expect(plain.forSource(null)).toBe(plain.ruleset)
    expect(plain.hasOverrides).toBe(false)
  })
})

describe("globMatch (minimatch 3 with matchBase)", () => {
  it.each([
    ["a/b/c.yaml", "*.yaml", true],
    ["a/b/c.yaml", "**/*.yaml", true],
    ["a/b/c.yaml", "a/*.yaml", false],
    ["../x/c.yaml", "*.yaml", true],
  ] as const)("%s %s", (source, pattern, expected) => {
    expect(globMatch(source, pattern)).toBe(expected)
  })
})
