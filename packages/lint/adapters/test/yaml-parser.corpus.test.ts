// The YAML parser swap (@aspec/yaml for @stoplight/yaml-ast-parser) changes nothing the linter sees: every corpus
// document parses through `parseYaml` and `redoclyLocator` exactly as through their e0d0fb4 versions (data with key
// order and shared objects, every diagnostic, node count, `hasRefs`, the range and key range of every path with
// `closest` false and true and missing children, Redocly's positions with and without `onKey`). Every path with
// FAST_LINT_FULL=1, else the first 500 per file; the vendors' test corpus only with FAST_LINT_FULL=1.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { compareYaml } from "../../test-support/yaml-differential.ts"
import { parseYaml } from "../src/yaml.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const TEST_CORPUS =
  process.env["FAST_LINT_TEST_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus"
const FULL = process.env["FAST_LINT_FULL"] === "1"

const listFiles = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name)
      const stat = statSync(path, { throwIfNoEntry: false })
      if (stat === undefined) return []
      if (stat.isDirectory()) return name === "node_modules" ? [] : listFiles(path)
      return /\.(ya?ml|json)$/.test(name) ? [path] : []
    })

const differences = (dir: string): string[] =>
  listFiles(dir).flatMap((file) =>
    compareYaml(readFileSync(file, "utf8"), file, FULL ? Infinity : 500).map(
      (difference) => `${file}: ${difference.what} ${difference.detail.slice(0, 300)}`,
    ),
  )

describe.skipIf(!existsSync(CORPUS))("the YAML parser against e0d0fb4's, the reference corpus", () => {
  it("gives every linted and referenced document as before", () => {
    expect(differences(CORPUS)).toEqual([])
  })
})

describe.skipIf(!FULL || !existsSync(TEST_CORPUS))(
  "the YAML parser against e0d0fb4's, the vendors' test corpus",
  () => {
    it("gives every file as before", () => {
      expect(differences(TEST_CORPUS)).toEqual([])
    })
  },
)

describe("documents nested deeper than the JSON scan reaches", () => {
  it("are read through the YAML parser, with the data of JSON.parse", () => {
    const text = `{"a": ${"[".repeat(50_000)}1${"]".repeat(50_000)}}`
    const doc = parseYaml(text, null)
    expect(doc.diagnostics).toEqual([])
    let depth = 0
    for (let value: unknown = (doc.data as { a: unknown }).a; Array.isArray(value); value = value[0]) depth++
    expect(depth).toBe(50_000)
    expect(doc.locate(["a", 0, 0], false)?.range.start).toEqual({ line: 0, character: 8 })
  })
})
