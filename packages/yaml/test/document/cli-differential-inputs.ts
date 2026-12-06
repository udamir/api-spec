// The inputs of the CLI differential: the CLI's YAML fixtures, the corpora's YAML files, the YAML test suite's
// inputs and fuzzed texts (generated, and mutations of the suite and the fixtures).

import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { CORPUS, TEST_CORPUS, YAML_TEST_SUITE } from "../corpora.ts"
import { generated, mutated, random } from "../fuzz-inputs.ts"

const CLI_TEST = fileURLToPath(new URL("../../../cli/test/", import.meta.url))

/** YAML files under `dir` (recursively, `node_modules` and broken links skipped), sorted. */
const yamlFiles = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name)
      const stat = statSync(path, { throwIfNoEntry: false })
      if (stat === undefined || name === "node_modules") return []
      if (stat.isDirectory()) return yamlFiles(path)
      return /\.ya?ml$/.test(name) ? [path] : []
    })

/** The YAML files under `dir` as named texts. */
const files = (dir: string, label: string, skip?: string): [string, string][] =>
  yamlFiles(dir)
    .filter((file) => skip === undefined || !file.startsWith(skip))
    .map((file) => [`${label}:${file.slice(dir.length)}`, readFileSync(file, "utf8")])

/** The YAML fixtures of aspec's CLI's tests. */
export const cliFixtures = (): [string, string][] => files(CLI_TEST, "cli")

/** Every input by source: the CLI's fixtures, the corpora, the test suite, then `iterations` fuzzed texts. */
export const inputs = (iterations: number, seed: number): [string, string][] => {
  const suite = files(YAML_TEST_SUITE, "suite")
  const fixtures = cliFixtures()
  const corpus = [...files(CORPUS, "corpus"), ...files(TEST_CORPUS, "test-corpus", YAML_TEST_SUITE)]
  const seeds = [...suite, ...fixtures].map(([, text]) => text)
  const next = random(seed)
  const fuzz: [string, string][] = []
  for (let i = 0; i < iterations; i++) {
    const text = next() < 0.5 ? generated(next) : mutated(next, seeds[Math.floor(next() * seeds.length)] as string)
    fuzz.push([`fuzz:${i}`, text])
  }
  return [...fixtures, ...corpus, ...suite, ...fuzz]
}
