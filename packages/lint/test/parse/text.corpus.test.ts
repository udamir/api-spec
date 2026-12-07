// Differential test of the JSON and YAML adapters against Spectral 6.17.1's parsers over the corpus documents
// (FAST_LINT_CORPUS): data with key order, parser diagnostics, and the range of every node path (sampled unless
// FAST_LINT_FULL=1), with `closest` false and true. Prints the parse times against Spectral's.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { parseDocument, spectralParserFor } from "../../src/parse/document.ts"
import { parseYaml } from "../../src/parse/yaml.ts"
import type { TextDocument } from "../../src/parse/types.ts"
import { compareWithSpectral, spectralDocument } from "./oracle.ts"
import type { ParserName, SpectralDocument } from "./oracle.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const FULL = process.env["FAST_LINT_FULL"] === "1"
const PATHS_PER_DOCUMENT = FULL ? Infinity : 1500

const listFiles = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return listFiles(path)
      return /\.(json|ya?ml)$/.test(name) ? [path] : []
    })

const time = (run: () => void): number => {
  const start = performance.now()
  run()
  return performance.now() - start
}

interface Totals {
  documents: number
  paths: number
  spectralMs: number
  oursMs: number
  oursLocateMs: number
  mismatches: string[]
}

const runCase = (
  totals: Totals,
  [text, source, parser]: [string, string, ParserName],
  parse: () => TextDocument,
): void => {
  let theirs: SpectralDocument | undefined
  let ours: TextDocument | undefined
  totals.spectralMs += time(() => {
    theirs = spectralDocument(text, parser, source)
  })
  totals.oursMs += time(() => {
    ours = parse()
  })
  totals.oursLocateMs += time(() => ours?.locate([], false))
  if (theirs === undefined || ours === undefined) throw new Error("not parsed")
  const result = compareWithSpectral(ours, theirs, parser, PATHS_PER_DOCUMENT)
  totals.documents++
  totals.paths += result.paths
  const name = `${parser} ${relative(CORPUS, source)}`
  if (!result.data) totals.mismatches.push(`${name}: data`)
  if (!result.keyOrder) totals.mismatches.push(`${name}: key order`)
  if (!result.diagnostics) totals.mismatches.push(`${name}: diagnostics`)
  for (const mismatch of result.rangeMismatches.slice(0, 3)) totals.mismatches.push(`${name}: ${mismatch}`)
}

const report = (label: string, totals: Totals): void => {
  const speedup = totals.spectralMs / totals.oursMs
  // oxlint-disable-next-line no-console -- the corpus run reports its numbers
  console.log(
    `${label}: ${totals.documents} documents, ${totals.paths} paths, Spectral ${totals.spectralMs.toFixed(0)} ms, ` +
      `ours ${totals.oursMs.toFixed(0)} ms (+${totals.oursLocateMs.toFixed(0)} ms first locate), ${speedup.toFixed(1)}x`,
  )
}

const empty = (): Totals => ({ documents: 0, paths: 0, spectralMs: 0, oursMs: 0, oursLocateMs: 0, mismatches: [] })

describe.skipIf(!existsSync(CORPUS))("text adapters against Spectral over the corpus", () => {
  const files = existsSync(CORPUS) ? listFiles(CORPUS) : []
  const roots = files.filter((file) => !relative(CORPUS, file).startsWith("multi"))
  const referenced = files.filter((file) => relative(CORPUS, file).startsWith("multi"))

  it("parses every linted document as Spectral's CLI does (the Yaml parser)", () => {
    const totals = empty()
    for (const file of roots) {
      const text = readFileSync(file, "utf8")
      runCase(totals, [text, file, "yaml"], () => parseYaml(text, file))
    }
    report("root documents (Yaml parser)", totals)
    expect(totals.mismatches).toEqual([])
    expect(totals.documents).toBe(roots.length)
  })

  it("parses every .json document as Spectral's Json parser does", () => {
    const totals = empty()
    for (const file of roots.filter((name) => name.endsWith(".json"))) {
      const text = readFileSync(file, "utf8")
      runCase(totals, [text, file, "json"], () => parseDocument(text, file, { referenced: true }))
    }
    report("root .json documents (Json parser)", totals)
    expect(totals.mismatches).toEqual([])
  })

  it("parses every split file as Spectral parses a referenced document", () => {
    const totals = empty()
    for (const file of referenced) {
      const text = readFileSync(file, "utf8")
      runCase(totals, [text, file, spectralParserFor(file, true)], () =>
        parseDocument(text, file, { referenced: true }),
      )
    }
    report("multi/ files (referenced)", totals)
    expect(totals.mismatches).toEqual([])
    expect(totals.documents).toBe(referenced.length)
  })
})
