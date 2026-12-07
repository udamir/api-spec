/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
import { createRequire } from "node:module"
import type { Format, GivenTarget, SpectralRule } from "../../../src/core/index.ts"
import { coreFunctions } from "../../../src/rules/functions.ts"
import { aas2_0, aas2_6, aas3, detectFormats, oas2, oas3, oas3_0, oas3_1 } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { resolveAlias, resolveAliasBranches, resolveAliasForFormats } from "../../../src/config/definition/alias.ts"
import { compileRuleset } from "../../../src/config/definition/compile.ts"
import { GivenCompiler } from "../../../src/config/definition/given.ts"

const require = createRequire(import.meta.url)
const core = require("@stoplight/spectral-core") as {
  Ruleset: new (definition: unknown) => {
    rules: Record<string, { getGivenForFormats(formats: Set<unknown> | null): string[] }>
  }
}
const spectralFormats = require("@stoplight/spectral-formats") as Record<string, Format>
const spectralFunctions = require("@stoplight/spectral-functions") as Record<string, unknown>

const OURS: readonly [Format, string][] = [
  [oas2, "oas2"],
  [oas3, "oas3"],
  [oas3_0, "oas3_0"],
  [oas3_1, "oas3_1"],
  [aas2_0, "aas2_0"],
  [aas2_6, "aas2_6"],
  [aas3, "aas3"],
]
const spectralOf = (format: Format): Format =>
  spectralFormats[OURS.find(([ours]) => ours === format)?.[1] ?? ""] ?? format

const definition = (then: unknown, map: (format: Format) => Format): unknown => ({
  formats: [oas2, oas3, oas3_0, oas3_1, aas2_0, aas2_6].map(map),
  aliases: {
    Scoped: {
      targets: [
        { formats: [oas2, oas3_0].map(map), given: ["$.v2or30"] },
        { formats: [oas3_1].map(map), given: ["$.v31", "#Plain"] },
      ],
    },
    Disjoint: {
      targets: [
        { formats: [oas3_0].map(map), given: ["$.v30"] },
        { formats: [oas3_1].map(map), given: ["$.v31"] },
      ],
    },
    Single: { targets: [{ formats: [aas2_0, aas2_6].map(map), given: ["$.async"] }] },
    Nested: { targets: [{ formats: [oas3].map(map), given: ["#Scoped.deep"] }] },
    Plain: ["$.plain"],
    Unknown: { targets: [{ formats: [aas3].map(map), given: ["$.never"] }] },
  },
  rules: {
    scoped: { given: ["#Scoped", "$.always"], then },
    disjoint: { given: "#Disjoint.x", then },
    single: { given: "#Single", then },
    nested: { given: "#Nested", then },
    unknown: { given: ["#Unknown", "$.u", "$.v"], then },
  },
})

const DOCUMENTS: readonly unknown[] = [
  { swagger: "2.0" },
  { openapi: "3.0.3" },
  { openapi: "3.1.0" },
  { swagger: "2.0", openapi: "3.1.0" },
  { asyncapi: "2.6.0" },
  { other: true },
]

/** The expressions a rule's IR targets give for the formats detected on `document` (the engine's `givenFor`). */
const givenFor = (given: readonly GivenTarget[], formats: ReadonlySet<Format>): string[] =>
  given.flatMap((target) =>
    (target.formats === null || target.formats.some((format) => formats.has(format))) &&
    (target.picks ?? []).every(
      (pick) =>
        formats.size > 0 &&
        pick.targets.findLastIndex((list) => list.some((format) => formats.has(format))) === pick.index,
    )
      ? [...target.expressions]
      : [],
  )

describe("scoped aliases as exclusive given targets (differential with getGivenForFormats)", () => {
  const spectral = new core.Ruleset(definition({ function: spectralFunctions["truthy"] }, spectralOf))
  const ruleset = compileRuleset(definition({ function: coreFunctions["truthy"] }, (format) => format)).ruleset

  it.each(DOCUMENTS.map((document) => [JSON.stringify(document), document] as const))("%s", (_name, document) => {
    const ours = detectFormats(document, ruleset.formats)
    const theirs = new Set(detectFormats(document, [...ruleset.formats].map(spectralOf)))
    for (const [name, rule] of Object.entries(spectral.rules)) {
      const ir = ruleset.rules[name] as SpectralRule
      expect([name, givenFor(ir.given, ours)]).toEqual([
        name,
        rule.getGivenForFormats(theirs.size === 0 ? null : theirs),
      ])
    }
  })

  it("gives each target the alias targets Spectral must pick, and adds no format to the ruleset", () => {
    const disjoint = ruleset.rules["disjoint"] as SpectralRule
    expect(disjoint.given).toEqual([
      { formats: null, expressions: ["$.v30.x"], picks: [{ targets: [[oas3_0], [oas3_1]], index: 0 }] },
      { formats: null, expressions: ["$.v31.x"], picks: [{ targets: [[oas3_0], [oas3_1]], index: 1 }] },
    ])
    const scoped = ruleset.rules["scoped"] as SpectralRule
    expect(scoped.given.at(-1)).toEqual({ formats: null, expressions: ["$.always"] })
    expect(ruleset.formats).toHaveLength(6)
  })
})

describe("GivenCompiler edge cases", () => {
  it("never applies a target when the ruleset has no formats or the target's formats are unknown", () => {
    const targets = [{ formats: [oas2], given: ["$.a"] }]
    expect(new GivenCompiler(new Set()).picksFor([{ alias: "A", index: 0, targets }])).toBeUndefined()
    expect(new GivenCompiler(new Set([oas3])).picksFor([{ alias: "A", index: 0, targets }])).toBeUndefined()
    expect(new GivenCompiler(new Set([oas3])).picksFor([])).toEqual([])
  })
})

describe("resolveAlias (spectral-core's alias.ts)", () => {
  const aliases = {
    A: ["$.a", "#B.c"],
    B: ["$.b"],
    S: {
      targets: [
        { formats: [oas2], given: ["$.s2"] },
        { formats: [oas3], given: ["$.s3"] },
      ],
    },
    Bad: 1,
  }

  it("expands aliases and scoped aliases", () => {
    expect(resolveAlias(aliases, "#A.x", null)).toEqual(["$.a.x", "$.b.c.x"])
    expect(resolveAlias(aliases, "#S", new Set([oas3]))).toEqual(["$.s3"])
    expect(resolveAlias(aliases, "#S", null)).toEqual([])
    expect(resolveAlias(aliases, "#Bad", null)).toEqual([])
    expect(resolveAliasForFormats([], new Set([oas2]))).toBeNull()
    expect(resolveAliasForFormats([{ formats: [oas2], given: ["$"] }], new Set())).toBeNull()
  })

  it("throws Spectral's errors", () => {
    expect(() => resolveAlias(aliases, "#!", null)).toThrow("Alias must match /^#([A-Za-z0-9_-]+)/")
    expect(() => resolveAlias({ A: ["#B"], B: ["#A"] }, "#A", null)).toThrow(
      'Alias "A" is circular. Resolution stack: A -> B -> A',
    )
    expect(() => resolveAlias(null, "#A", null)).toThrow('Alias "A" does not exist')
  })

  it("lists every branch of a scoped alias, and none of an invalid alias", () => {
    expect(resolveAlias({ T: { targets: [1] } }, "#T", null)).toEqual([])
    expect(resolveAliasBranches(aliases, "#S").map((branch) => branch.expression)).toEqual(["$.s2", "$.s3"])
    expect(resolveAliasBranches(aliases, "#Bad")).toEqual([])
    expect(resolveAliasBranches(aliases, "#A")).toHaveLength(2)
  })
})
