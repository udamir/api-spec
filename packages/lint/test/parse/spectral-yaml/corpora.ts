// The oracle corpora (a copy of `@api-spec/yaml`'s `test/corpora.ts`) (paths overridable): the reference corpus's
// documents (FAST_LINT_CORPUS), the vendors' test corpus (FAST_LINT_TEST_CORPUS) and the official YAML test suite in it
// (`yaml-test-suite/`, data-2022-01-17).

import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"

export const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
export const TEST_CORPUS =
  process.env["FAST_LINT_TEST_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus"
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
