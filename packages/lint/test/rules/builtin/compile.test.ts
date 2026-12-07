// oxlint-disable unicorn/no-thenable -- rule definitions and the IR name their clauses `then`
import { AspecLintError, type RuleFunction, type SpectralRule } from "../../../src/core/index.ts"
import { oas2, oas3 } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { compileBuiltinRuleset } from "../../../src/rules/builtin/compile.ts"
import type { RulesetDefinition } from "../../../src/rules/builtin/types.ts"

const truthy: RuleFunction = () => undefined
const functions = { truthy }
const worlds = [[oas2], [oas3], []]

const spectralRule = (definition: RulesetDefinition, name: string): SpectralRule => {
  const rule = compileBuiltinRuleset({ name: "test", definition, functions, worlds }).rules[name]
  if (rule?.type !== "spectral") throw new Error(name)
  return rule
}

describe("compileBuiltinRuleset", () => {
  const definition: RulesetDefinition = {
    documentationUrl: "https://example.com/rules",
    formats: [oas2],
    aliases: { Info: ["$.info"] },
    rules: {
      plain: { given: "#Info", then: { function: "truthy" } },
      full: {
        description: "d",
        message: "m",
        severity: "error",
        recommended: false,
        formats: [oas3],
        given: ["$.a", "$.b"],
        resolved: false,
        documentationUrl: "https://example.com/full",
        then: [{ field: "x", function: "truthy", functionOptions: { a: 1 } }, { function: "truthy" }],
      },
    },
  }

  it("applies Spectral's defaults", () => {
    const ruleset = compileBuiltinRuleset({ name: "test", definition, functions, worlds })
    expect(ruleset).toMatchObject({
      name: "test",
      documentationUrl: "https://example.com/rules",
      aliases: { Info: ["$.info"] },
      formats: [oas2, oas3],
      parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
      locationOverrides: [],
    })
    expect(spectralRule(definition, "plain")).toEqual({
      type: "spectral",
      name: "plain",
      description: null,
      message: null,
      severity: 1,
      enabled: true,
      recommended: true,
      formats: [oas2],
      documentationUrl: "https://example.com/rules#plain",
      given: [{ formats: null, expressions: ["$.info"] }],
      then: [{ function: truthy, functionName: "truthy" }],
      resolved: true,
    })
  })

  it("keeps what a rule writes", () => {
    expect(spectralRule(definition, "full")).toMatchObject({
      description: "d",
      message: "m",
      severity: 0,
      enabled: false,
      recommended: false,
      formats: [oas3],
      documentationUrl: "https://example.com/full",
      given: [{ formats: null, expressions: ["$.a", "$.b"] }],
      then: [
        { field: "x", function: truthy, functionName: "truthy", functionOptions: { a: 1 } },
        { function: truthy, functionName: "truthy" },
      ],
      resolved: false,
    })
  })

  it("has no documentation URL and no aliases when the definition has none", () => {
    const bare: RulesetDefinition = { formats: [], rules: { r: { given: "$", then: { function: "truthy" } } } }
    const ruleset = compileBuiltinRuleset({ name: "bare", definition: bare, functions, worlds })
    expect(ruleset.documentationUrl).toBeNull()
    expect(ruleset.aliases).toEqual({})
    expect(spectralRule(bare, "r")).toMatchObject({ formats: [], documentationUrl: null })
  })

  it("rejects functions that are not in the registry", () => {
    const unknown: RulesetDefinition = { formats: [], rules: { r: { given: "$", then: { function: "nope" } } } }
    expect(() => compileBuiltinRuleset({ name: "x", definition: unknown, functions, worlds })).toThrow(
      new AspecLintError("ruleset-invalid", 'Function "nope" is not defined'),
    )
  })
})
