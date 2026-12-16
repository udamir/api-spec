// The JSON and YAML parsers on the corpus of API descriptions (ASPEC_LINT_CORPUS): every document reads without a
// crash, to the data `JSON.parse` or `@api-spec/yaml` `parse` reads, and every path of its data is located (a member
// a merge key brings in, at its mapping). By default the first 20,000 paths of each document; every path with
// ASPEC_LINT_FULL=1. Skipped when the corpus is not there.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "@api-spec/yaml"
import { describe, expect, it } from "vite-plus/test"
import { isObjectLike } from "../../src/core/index.ts"
import type { JsonPath, Segment } from "../../src/core/index.ts"
import { parseDocument } from "../../src/parse/index.ts"
import type { TextDocument } from "../../src/parse/index.ts"

const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? join(import.meta.dirname, "../../../../../speclint-poc/corpus/cache")
const LIMIT = process.env["ASPEC_LINT_FULL"] === "1" ? Infinity : 20_000

const files = existsSync(CORPUS)
  ? readdirSync(CORPUS)
      .filter((name) => /\.(?:json|ya?ml)$/.test(name))
      .sort()
  : []

/** The paths of a value, parents first, each shared value walked once, up to `limit`. */
const pathsOf = (data: unknown, limit: number): JsonPath[] => {
  const out: JsonPath[] = []
  const seen = new Set<object>()
  const queue: [unknown, Segment[]][] = [[data, []]]
  for (let at = 0; at < queue.length && out.length < limit; at++) {
    const [value, path] = queue[at] as [unknown, Segment[]]
    out.push(path)
    if (!isObjectLike(value) || seen.has(value)) continue
    seen.add(value)
    const keys: Segment[] = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value)
    for (const key of keys) queue.push([(value as Record<Segment, unknown>)[key], [...path, key]])
  }
  return out
}

/** A path the document cannot locate: none, unless its member comes from a merge key of its mapping. */
const unlocated = (doc: TextDocument, path: JsonPath): boolean =>
  doc.locate(path, false) === undefined && doc.locate([...path.slice(0, -1), "<<"], false) === undefined

describe.skipIf(files.length === 0)("JSON and YAML parsers on the corpus", () => {
  it.each(files)("%s", (name) => {
    const file = join(CORPUS, name)
    const text = readFileSync(file, "utf8")
    const doc = parseDocument(text, file)
    const expected = name.endsWith(".json") ? JSON.parse(text) : parse(text, { merge: true, duplicateKeys: "last" })
    expect(doc.data).toEqual(expected)
    expect(doc.diagnostics.filter((result) => result.severity === 0)).toEqual([])
    const missing = pathsOf(doc.data, LIMIT).filter((path) => unlocated(doc, path))
    expect(missing.slice(0, 5)).toEqual([])
  })
})
