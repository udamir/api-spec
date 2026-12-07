// Spectral's core-function cases that need the ruleset loader (packages/functions/test/fixtures/spectral-functions):
// the 56 option-validation cases (the ruleset is rejected with Spectral's AggregateError: messages, codes, paths) and
// the 2 cases whose ruleset is JavaScript (options holding a RegExp or a function).

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseDocument } from "../../src/parse/index.ts"
import type { LintResult } from "../../src/core/index.ts"
import { lint } from "../../src/engine/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import { coreFunctions } from "../../src/rules/functions.ts"
import { describe, expect, it } from "vite-plus/test"
import { compileRuleset } from "../../src/config/index.ts"
import { comparable, difference, type Comparable } from "./support/fixtures.ts"

const SUITE = join(import.meta.dirname, "../rules/fixtures/spectral-functions")

interface FunctionCase {
  readonly id: string
  readonly ruleset: unknown
  readonly documents: Readonly<Record<string, string>>
  readonly entry: string
  readonly requires?: readonly string[]
  readonly spectral: { readonly results?: readonly Comparable[]; readonly error?: SerializedError }
}

interface SerializedError {
  readonly $error: string
  readonly message: string
  readonly code?: string
  readonly path?: readonly string[]
  readonly errors?: readonly SerializedError[]
}

const cases: FunctionCase[] = readdirSync(SUITE)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .flatMap((name) => JSON.parse(readFileSync(join(SUITE, name), "utf8")) as FunctionCase[])

/** The converter's encoding of values JSON cannot hold: `{ $regexp }`, `{ $function, source }`; names of functions. */
const revive = (value: unknown, key?: string): unknown => {
  if (Array.isArray(value)) return value.map((item) => revive(item))
  if (typeof value !== "object" || value === null) return key === "function" ? coreFunctions[String(value)] : value
  const record = value as Record<string, unknown>
  if (typeof record["$regexp"] === "string") {
    const match = /^\/(.*)\/([a-z]*)$/s.exec(record["$regexp"])
    return new RegExp(match?.[1] ?? "", match?.[2])
  }
  if (typeof record["$function"] === "string") {
    // oxlint-disable-next-line typescript/no-implied-eval -- the fixture stores a function's source
    const holder = new Function(`return ({ ${String(record["source"])} })`)() as Record<string, unknown>
    return holder[record["$function"]] ?? Object.values(holder)[0]
  }
  return Object.fromEntries(Object.entries(record).map(([name, item]) => [name, revive(item, name)]))
}

const serialize = (error: unknown): SerializedError => {
  const record = error as { message: string; code?: string; path?: readonly string[]; errors?: unknown[] }
  return {
    $error: error instanceof AggregateError ? "AggregateError" : "Error",
    message: record.message,
    ...(record.code === undefined ? {} : { code: record.code }),
    ...(record.path === undefined ? {} : { path: [...record.path] }),
    ...(record.errors === undefined ? {} : { errors: record.errors.map(serialize) }),
  }
}

/** Lints the case's document (source-less, as the upstream tests do) with its ruleset. */
const lintCase = async (fixture: FunctionCase): Promise<LintResult[]> => {
  const loaded = compileRuleset(revive(fixture.ruleset))
  const entry = parseDocument(fixture.documents[fixture.entry] ?? "", null)
  const bundled = await bundle(entry, { readFile: () => Promise.reject(new Error("no file")), parse: parseDocument })
  return lint(bundled, loaded.ruleset)
}

const validation = cases.filter((fixture) => fixture.spectral.error !== undefined)
const javascript = cases.filter((fixture) => fixture.requires?.includes("js-ruleset") === true)

describe("Spectral's option-validation cases", () => {
  it("has the 56 cases", () => {
    expect(validation).toHaveLength(56)
  })
  it.each(validation.map((fixture) => [fixture.id, fixture] as const))("%s", async (_id, fixture) => {
    const expected = fixture.spectral.error
    if (expected?.message.startsWith('Function "') === true) {
      // the function throws while linting: Spectral fails the lint, the engine reports a rule error (D-07)
      const results = await lintCase(fixture)
      expect(results.map((r) => [r.code, r.message])).toEqual([["rule-error", `Rule "my-rule": ${expected.message}`]])
      return
    }
    let thrown: unknown
    try {
      compileRuleset(revive(fixture.ruleset))
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeDefined()
    expect(serialize(thrown)).toEqual(fixture.spectral.error)
  })
})

describe("Spectral's function cases with a JavaScript ruleset", () => {
  it("has the 2 cases", () => {
    expect(javascript).toHaveLength(2)
  })
  it.each(javascript.map((fixture) => [fixture.id, fixture] as const))("%s", async (_id, fixture) => {
    const results = await lintCase(fixture)
    expect(difference(comparable(results, ""), fixture.spectral.results ?? [])).toBeUndefined()
  })
})
