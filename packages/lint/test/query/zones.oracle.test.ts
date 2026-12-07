// nimma 0.2.3's traversal zones, compared with the zones nimma itself generates (its compiled source declares them).

import { describe, expect, it } from "vite-plus/test"
import { compileJsonPath } from "../../src/query/expression.ts"
import { buildZones } from "../../src/query/zones.ts"
import { nimmaSource } from "./oracle.ts"

const STEPS = [
  ".a",
  ".b",
  "[0]",
  ".*",
  "[*]",
  "..a",
  "..*",
  "[a,b]",
  "['k','a']",
  "[?(@.y)]",
  "[1:]",
  ".[b]",
  "..[?(@.y)]",
  "@number()",
]

/** Deterministic pseudo-random expression sets (mulberry32). */
const sets = (count: number): string[][] => {
  let seed = 7
  const random = (): number => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!
  const expression = (): string => {
    let out = "$"
    for (let i = 0, n = 1 + Math.floor(random() * 4); i < n; i++) out += pick(STEPS)
    return out + pick(["", "", "^", "~"])
  }
  return Array.from({ length: count }, () => Array.from({ length: 1 + Math.floor(random() * 4) }, expression))
}

const nimmaZones = (expressions: string[]): unknown => {
  const match = /const zones = (.*?);\n/s.exec(nimmaSource(expressions))
  return match === null ? undefined : JSON.parse(match[1]!)
}

describe("traversal zones are nimma's", () => {
  it("for random expression sets", () => {
    let compared = 0
    for (const expressions of sets(3000)) {
      let expected: unknown
      try {
        expected = nimmaZones(expressions)
      } catch {
        continue
      }
      const unique = [...new Set(expressions)]
      expect(buildZones(unique.map((source) => compileJsonPath(source).zone)), unique.join(" | ")).toEqual(expected)
      compared++
    }
    expect(compared).toBeGreaterThan(2000)
  })
})
