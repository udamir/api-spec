// The YAML parser swap (the loader of `src/parse/spectral-yaml/` for @stoplight/yaml-ast-parser) changes nothing the
// linter sees: every corpus document parses through `parseYaml` and `redoclyLocator` exactly as through their e0d0fb4
// versions (data with key order and shared objects, every diagnostic, node count, `hasRefs`, the range and key range of
// every path with `closest` false and true and missing children, Redocly's positions with and without `onKey`). Every
// path with FAST_LINT_FULL=1, else the first 500 per file; the vendors' test corpus only with FAST_LINT_FULL=1.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { compareYaml } from "../support/yaml-differential.ts"
import { DocumentTooDeepError, MAX_DEPTH, parseYaml } from "../../src/parse/yaml.ts"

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
  it("gives every linted and referenced document as before", { timeout: 3_600_000 }, () => {
    expect(differences(CORPUS)).toEqual([])
  })
})

describe.skipIf(!FULL || !existsSync(TEST_CORPUS))(
  "the YAML parser against e0d0fb4's, the vendors' test corpus",
  () => {
    it("gives every file as before", { timeout: 3_600_000 }, () => {
      expect(differences(TEST_CORPUS)).toEqual([])
    })
  },
)

const nested = (depth: number): string => `{"a": ${"[".repeat(depth - 1)}1${"]".repeat(depth - 1)}}`

describe("deeply nested documents", () => {
  it("are read up to MAX_DEPTH, JSON with the data of JSON.parse", () => {
    const flow = `a: ${"[".repeat(MAX_DEPTH - 1)}1${"]".repeat(MAX_DEPTH - 1)}\n`
    for (const text of [nested(MAX_DEPTH), flow]) {
      const doc = parseYaml(text, null)
      expect(doc.diagnostics).toEqual([])
      let depth = 1
      for (let value: unknown = (doc.data as { a: unknown }).a; Array.isArray(value); value = value[0]) depth++
      expect(depth).toBe(MAX_DEPTH)
    }
  })

  it("deeper are refused with DocumentTooDeepError (a RangeError), never a stack overflow", () => {
    for (const depth of [MAX_DEPTH + 1, 50_000]) {
      expect(() => parseYaml(nested(depth), null)).toThrow(DocumentTooDeepError)
      expect(() => parseYaml(`a: ${nested(depth)}`, null)).toThrow(new DocumentTooDeepError(depth + 1).message)
    }
  })
})
