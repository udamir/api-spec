// Oracle for differential tests: Spectral's own query setup (nimma 0.2.3 with the jsonpath-plus fallback).

import { createRequire } from "node:module"
import type { JsonPath } from "../../src/core/index.ts"
import { QueryPlan } from "../../src/query/plan.ts"
import type { RunOptions } from "../../src/query/types.ts"

const require = createRequire(import.meta.url)
const spectralRequire = createRequire(require.resolve("@stoplight/spectral-core"))

interface NimmaScope {
  readonly path: JsonPath
  readonly value: unknown
}
type NimmaCallback = (scope: NimmaScope) => void
interface NimmaInstance {
  readonly sourceCode: string
  query(input: unknown, callbacks: Record<string, NimmaCallback>): void
}
type NimmaConstructor = new (expressions: string[], options: Record<string, unknown>) => NimmaInstance

const { default: Nimma } = spectralRequire("nimma/legacy") as { default: NimmaConstructor }
const { jsonPathPlus } = spectralRequire("nimma/fallbacks") as { jsonPathPlus: unknown }

export const NIMMA_OPTIONS = { fallback: jsonPathPlus, unsafe: false, output: "auto", customShorthands: {} }

/** Compiles and runs nimma on `data` with no-op callbacks, as Spectral's runner does once per lint (benchmarks). */
export const nimmaQuery = (expressions: readonly string[], data: unknown): void => {
  const callbacks: Record<string, NimmaCallback> = {}
  for (const expression of expressions) callbacks[expression] = () => undefined
  new Nimma([...expressions], NIMMA_OPTIONS).query(data, callbacks)
}

/** The JavaScript nimma generates for a set of expressions. */
export const nimmaSource = (expressions: readonly string[]): string =>
  new Nimma([...new Set(expressions)], NIMMA_OPTIONS).sourceCode

export interface Match {
  readonly path: JsonPath
  readonly value: unknown
}

/** Matches per expression as Spectral's runner gets them (paths copied, as `lintNode` does). */
export const nimmaMatches = (expressions: readonly string[], data: unknown): Map<string, Match[]> => {
  const out = new Map<string, Match[]>()
  const unique = [...new Set(expressions)]
  for (const expression of unique) out.set(expression, [])
  const callbacks: Record<string, NimmaCallback> = {}
  for (const expression of unique)
    callbacks[expression] = (scope) => out.get(expression)!.push({ path: [...scope.path], value: scope.value })
  new Nimma(unique, NIMMA_OPTIONS).query(data, callbacks)
  return out
}

export const planMatches = (
  expressions: readonly string[],
  data: unknown,
  options: RunOptions = {},
): Map<string, Match[]> => {
  const out = new Map<string, Match[]>()
  const unique = [...new Set(expressions)]
  for (const expression of unique) out.set(expression, [])
  new QueryPlan(unique).run(data, (index, path, value) => out.get(unique[index]!)!.push({ path, value }), options)
  return out
}

/** Objects that occur more than once in a tree (the shared subtrees of a dereferenced document). */
export const sharedNodes = (root: unknown): ((node: object) => boolean) => {
  const seen = new Set<object>()
  const shared = new Set<object>()
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== "object") return
    if (seen.has(value)) {
      shared.add(value)
      return
    }
    seen.add(value)
    for (const child of Object.values(value)) walk(child)
  }
  walk(root)
  return (node) => shared.has(node)
}

export interface Difference {
  readonly expression: string
  readonly kind: "set" | "order" | "value"
  readonly nimma: readonly Match[]
  readonly plan: readonly Match[]
}

const pathKey = (match: Match): string => JSON.stringify(match.path)

/** Compares match lists: paths (with segment types), values by identity, order. */
export const compareMatches = (expected: Map<string, Match[]>, actual: Map<string, Match[]>): Difference[] => {
  const differences: Difference[] = []
  for (const [expression, nimma] of expected) {
    const plan = actual.get(expression) ?? []
    const a = nimma.map(pathKey)
    const b = plan.map(pathKey)
    if (a.join("\n") !== b.join("\n")) {
      const sameSet = [...a].sort().join("\n") === [...b].sort().join("\n")
      differences.push({ expression, kind: sameSet ? "order" : "set", nimma, plan })
    } else if (nimma.some((match, i) => !Object.is(match.value, plan[i]?.value))) {
      differences.push({ expression, kind: "value", nimma, plan })
    }
  }
  return differences
}
