import { AspecLintError } from "../../../src/core/index.ts"
import { oas2, oas3, oas3_0, oas3_1 } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { givenTargets, resolveAlias, type Aliases } from "../../../src/rules/builtin/aliases.ts"

const aliases: Aliases = {
  PathItem: ["$.paths[*]"],
  Operation: ["#PathItem[get,put]"],
  Response: {
    targets: [
      { formats: [oas2], given: ["#Operation.responses[*]", "$.responses[*]"] },
      { formats: [oas3], given: ["#Operation.responses[*]", "$.components.responses[*]"] },
    ],
  },
  Arrays: {
    targets: [
      { formats: [oas2, oas3_0], given: ["$..a"] },
      { formats: [oas3_1], given: ["$..a", "$..b"] },
    ],
  },
  Self: ["#Self.x"],
  Loop: ["#Other"],
  Other: ["#Loop"],
}

const worlds = [[oas2], [oas3, oas3_0], [oas3, oas3_1], [oas3], []] as const

describe("resolveAlias", () => {
  it("expands simple and scoped aliases (the last target with a detected format)", () => {
    expect(resolveAlias(aliases, "$.info", null)).toEqual(["$.info"])
    expect(resolveAlias(aliases, "#Operation.tags", null)).toEqual(["$.paths[*][get,put].tags"])
    expect(resolveAlias(aliases, "#Response", new Set([oas3, oas3_0]))).toEqual([
      "$.paths[*][get,put].responses[*]",
      "$.components.responses[*]",
    ])
    expect(resolveAlias(aliases, "#Response", null)).toEqual([])
    expect(resolveAlias(aliases, "#Response", new Set())).toEqual([])
  })

  it("throws Spectral's errors for invalid, unknown and circular aliases", () => {
    expect(() => resolveAlias(aliases, "#", null)).toThrow("Alias must match /^#([A-Za-z0-9_-]+)/")
    expect(() => resolveAlias(aliases, "#Missing", null)).toThrow('Alias "Missing" does not exist')
    expect(() => resolveAlias(aliases, "#Self", null)).toThrow(
      'Alias "Self" is circular. Resolution stack: Self -> Self',
    )
    expect(() => resolveAlias(aliases, "#Loop", null)).toThrow(
      'Alias "Loop" is circular. Resolution stack: Loop -> Other -> Loop',
    )
    expect(() => resolveAlias(aliases, "#Missing", null)).toThrow(AspecLintError)
  })
})

describe("givenTargets", () => {
  it("gives one target without formats when the expressions do not depend on them", () => {
    expect(givenTargets(aliases, ["#Operation", "$.x"], worlds)).toEqual([
      { formats: null, expressions: ["$.paths[*][get,put]", "$.x"] },
    ])
    expect(givenTargets(aliases, ["#Operation"], [])).toEqual([{ formats: null, expressions: ["$.paths[*][get,put]"] }])
  })

  it("gives exclusive targets per format for scoped aliases", () => {
    const running = worlds.slice(0, 4)
    expect(givenTargets(aliases, ["#Response"], running)).toEqual([
      { formats: null, expressions: ["$.paths[*][get,put].responses[*]"] },
      { formats: [oas2], expressions: ["$.responses[*]"] },
      { formats: [oas3, oas3_0, oas3_1], expressions: ["$.components.responses[*]"] },
    ])
    expect(givenTargets(aliases, ["#Arrays"], running)).toEqual([
      { formats: [oas2, oas3_0, oas3_1], expressions: ["$..a"] },
      { formats: [oas3_1], expressions: ["$..b"] },
    ])
  })

  it("throws when the worlds of an expression cannot be selected by format", () => {
    const tangled: Aliases = { A: { targets: [{ formats: [oas3], given: ["$.a"] }] } }
    expect(() => givenTargets(tangled, ["#A", "$.b"], [[oas3], [oas3, oas3_0], []])).not.toThrow()
    const ambiguous: Aliases = {
      A: {
        targets: [
          { formats: [oas3], given: ["$.a"] },
          { formats: [oas3_0], given: [] },
        ],
      },
    }
    expect(() => givenTargets(ambiguous, ["#A"], [[oas3, oas3_0], [oas3]])).toThrow(
      'The scoped aliases of "$.a" cannot be told apart by format',
    )
  })
})
