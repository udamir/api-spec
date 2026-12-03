/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
import { createRequire } from "node:module"
import type { Format, GivenTarget, SpectralRule } from "@fast-lint/core"
import { coreFunctions } from "@fast-lint/functions"
import { aas2_0, aas2_6, aas3, detectFormats, oas2, oas3, oas3_0, oas3_1 } from "@fast-lint/model"
import { describe, expect, it } from "vite-plus/test"
import { resolveAlias, resolveAliasBranches, resolveAliasForFormats } from "./alias.ts"
import { compileRuleset } from "./compile.ts"
import { GivenCompiler } from "./given.ts"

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

/** The expressions a rule's IR targets give for the formats detected on `document`. */
const givenFor = (given: readonly GivenTarget[], formats: ReadonlySet<Format>): string[] =>
  given.flatMap((target) =>
    target.formats === null || target.formats.some((format) => formats.has(format)) ? [...target.expressions] : [],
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

  it("uses formats as they are when the targets exclude each other, and generated formats otherwise", () => {
    const disjoint = ruleset.rules["disjoint"] as SpectralRule
    expect(disjoint.given.map((target) => target.formats)).toEqual([[oas3_0], [oas3_1]])
    const scoped = ruleset.rules["scoped"] as SpectralRule
    expect(scoped.given[0]?.formats?.[0]?.displayName).toBe("scoped alias Scoped#0")
    expect(ruleset.formats.length).toBeGreaterThan(6)
  })
})

describe("GivenCompiler edge cases", () => {
  it("never applies a target when the ruleset has no formats or the target's formats are unknown", () => {
    const targets = [{ formats: [oas2], given: ["$.a"] }]
    expect(new GivenCompiler(new Set()).formatsFor([{ alias: "A", index: 0, targets }])).toBeUndefined()
    expect(new GivenCompiler(new Set([oas3])).formatsFor([{ alias: "A", index: 0, targets }])).toBeUndefined()
    expect(new GivenCompiler(new Set([oas3])).formatsFor([])).toBeNull()
    const compiler = new GivenCompiler(new Set([oas2, oas3]))
    const conditions = [{ alias: "A", index: 0, targets: [...targets, { formats: new Set([oas3]), given: ["$.b"] }] }]
    expect(compiler.formatsFor(conditions)?.[0]).toBe(compiler.formatsFor(conditions)?.[0])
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
