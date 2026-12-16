// The oracle corpora (paths overridable): the reference corpus's documents (ASPEC_LINT_CORPUS), the vendors' test
// corpus (ASPEC_LINT_TEST_CORPUS) and the official YAML test suite in it (`yaml-test-suite/`, data-2022-01-17). Also
// read by the benchmarks in `../bench/` (one home for the corpus locations, so tests and benchmarks read the same files).

import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"

/** The directory that holds the repository. */
const SIBLINGS = resolve(import.meta.dirname, "../../../..")

export const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? join(SIBLINGS, "speclint-poc/corpus/cache")
export const TEST_CORPUS = process.env["ASPEC_LINT_TEST_CORPUS"] ?? join(SIBLINGS, "fast-linter-test-corpus")
export const YAML_TEST_SUITE = join(TEST_CORPUS, "yaml-test-suite")

/** YAML and JSON files under `dir` (and the test suite's `in.yaml`), sorted; broken links skipped. */
export const listFiles = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name)
      const stat = statSync(path, { throwIfNoEntry: false })
      if (stat === undefined) return []
      if (stat.isDirectory()) return name === "node_modules" ? [] : listFiles(path)
      return /\.(ya?ml|json)$/.test(name) ? [path] : []
    })

/** A corpus document: its file name and text. */
export interface Input {
  readonly name: string
  readonly text: string
}

/** The reference corpus's YAML documents (the 49 API descriptions), sorted by file name. */
export const corpusYaml = (): Input[] =>
  readdirSync(CORPUS)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => ({ name, text: readFileSync(join(CORPUS, name), "utf8") }))
