// The parser-js scenarios of rules `spectral:asyncapi` has no equivalent for (stage C11): each case enables its rule
// as a `.spectral.*` file would, by parser-js's id (an alias of a catalog rule, D-53; Spectral's `true`, so the rule's
// own severity), compiles the selection through the catalog with the parser-js and Spectral implementations and
// compares with parser-js's own expectation (the results with the rule's code, same count and order, each containing
// the expected fields). A case whose
// result differs is listed with its cause in `parser-js-divergent.ts` (and DIVERGENCES.md).

import type { Ruleset } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import {
  asyncApiParserImplementation,
  asyncApiParserRuleset,
  builtinRulesets,
  compileCatalog,
  loadCatalog,
  resolveRuleId,
  spectralImplementation,
  targetSetting,
  targetSettings,
  type SeverityName,
} from "../../src/rules/index.ts"
import { PARSER_JS_ONLY_DIVERGENT } from "./parser-js-divergent.ts"
import { comparable, type Comparable, lintCase } from "./scenario.ts"

export interface ParserJsCase {
  readonly id: string
  readonly rule: string
  readonly documents: Readonly<Record<string, string>>
  readonly entry: string
  readonly upstream: { readonly results: readonly Readonly<Record<string, unknown>>[] }
}

const catalog = await loadCatalog(["api"])
const providers = [asyncApiParserImplementation(), spectralImplementation(builtinRulesets)]

/** Spectral's `true` keeps the rule's default severity: the catalog's parser-js defaults of the alias. */
const defaultSeverity = (id: string): SeverityName | undefined =>
  [...catalog.rules.values()]
    .flatMap((rule) => rule.aliases)
    .find((alias) => alias.vendor === "asyncapi-parser" && alias.id === id)?.spectral?.severity

/** The ruleset of a parser-js id through the catalog; undefined for an id the catalog places outside its rules. */
const rulesetOf = (id: string): Ruleset | undefined => {
  const resolution = resolveRuleId(catalog, "spectral", id)
  if (resolution === undefined) return undefined
  const severity = defaultSeverity(id)
  const input = { severity, strength: "explicit", layer: ".spectral.yaml" } as const
  const settings = resolution.targets.flatMap((target) => targetSettings(target, targetSetting(target, input)))
  const compiled = compileCatalog({ catalog, settings, implementations: providers })
  expect(compiled.missing).toEqual([])
  return compiled.ruleset
}

/**
 * For an id the catalog places outside its rules (`asyncapi-is-asyncapi`: format detection), a ruleset with no rules
 * that knows parser-js's formats.
 */
const detection = (id: string): Ruleset => {
  expect(catalog.notRules.filter((item) => item.vendor === "asyncapi-parser").map((item) => item.id)).toContain(id)
  return { ...asyncApiParserRuleset(), rules: {} }
}

const field = (key: string, value: unknown): unknown =>
  key === "path" && Array.isArray(value) ? value.map(String) : value

/** `expect.objectContaining(expected)` (array indexes in paths compared as written by parser-js, as strings). */
const contains = (actual: Comparable, expected: Readonly<Record<string, unknown>>): boolean => {
  const fields = new Map<string, unknown>(Object.entries(actual))
  return Object.entries(expected).every(
    ([key, value]) => JSON.stringify(field(key, fields.get(key))) === JSON.stringify(field(key, value)),
  )
}

const agrees = (actual: readonly Comparable[], expected: ParserJsCase["upstream"]["results"]): boolean =>
  actual.length === expected.length &&
  expected.every((want, index) => {
    const got = actual[index]
    return got !== undefined && contains(got, want)
  })

const run = async (c: ParserJsCase): Promise<Comparable[]> => {
  const ruleset = rulesetOf(c.rule) ?? detection(c.rule)
  const results = await lintCase({ ruleset, text: c.documents[c.entry] ?? "", source: c.entry, parser: "json" })
  return results.map(comparable)
}

export const parserJsOnly = (cases: readonly ParserJsCase[]): void => {
  describe("parser-js-only rules through the catalog (parser-js aliases)", () => {
    const totals = { cases: 0, agreeing: 0 }
    it.each(cases.map((c) => [c.id, c] as const))("%s", async (_id, c) => {
      const actual = await run(c)
      expect(actual.filter((result) => result.code === "rule-error")).toEqual([])
      const own = actual.filter((result) => result.code === c.rule)
      const agreeing = agrees(own, c.upstream.results)
      const detail = JSON.stringify({ actual, upstream: c.upstream.results })
      expect(agreeing, detail).toBe(PARSER_JS_ONLY_DIVERGENT[c.id] === undefined)
      totals.cases++
      if (agreeing) totals.agreeing++
    })

    it("summary", () => {
      console.log(`parser-js-only: ${totals.cases} cases, ${totals.agreeing} agree with parser-js`)
      expect(totals).toEqual({ cases: 49, agreeing: 49 - Object.keys(PARSER_JS_ONLY_DIVERGENT).length })
    })
  })
}
