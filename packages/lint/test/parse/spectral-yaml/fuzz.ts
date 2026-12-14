// The differential fuzz: compares the syntax tree (against yaml-ast-parser) and the parse (against the e0d0fb4 walk and
// locator) of generated and mutated YAML, and gives each input that differs (or throws differently). Run by
// `fuzz.test.ts`; a long run from the command line: `scripts/spectral-yaml-fuzz.ts`.

import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { firstDifference, newOutcome, oldOutcome } from "./ast-oracle.ts"
import { compareParse } from "./differential.ts"
import { generated, mutated, random } from "./fuzz-inputs.ts"
import { YAML_TEST_SUITE } from "./corpora.ts"

const listFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    const stat = statSync(path, { throwIfNoEntry: false })
    if (stat === undefined) return []
    if (stat.isDirectory()) return listFiles(path)
    return /\.ya?ml$/.test(name) && stat.size < 20_000 ? [path] : []
  })

/** Runs `iterations` inputs from `seed`; the differing inputs (with their first difference) and the count of throws. */
export const fuzz = (iterations: number, seed: number, seeds: readonly string[]) => {
  const next = random(seed)
  const differences: string[] = []
  let throws = 0
  for (let i = 0; i < iterations; i++) {
    const text = next() < 0.5 ? generated(next) : mutated(next, seeds[Math.floor(next() * seeds.length)] ?? "")
    const old = oldOutcome(text)
    if (old.lines[0]?.startsWith("throws")) throws++
    const tree = firstDifference(old, newOutcome(text))
    const parsed = tree === undefined ? compareParse(text, 200) : []
    if (tree !== undefined || parsed.length > 0)
      differences.push(`${JSON.stringify(text)} ${tree ?? parsed.join("; ")}`)
  }
  return { differences, throws }
}

export const seedTexts = (): string[] => listFiles(YAML_TEST_SUITE).map((file) => readFileSync(file, "utf8"))
