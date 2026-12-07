// Differential test: format detection equals @stoplight/spectral-formats 1.9.0 (Spectral 6.17.1) on every corpus
// document, for every format Spectral exports.

import * as spectral from "@stoplight/spectral-formats"
import { describe, expect, it } from "vite-plus/test"
import * as formats from "../../src/model/formats.ts"
import { corpusAvailable, corpusDocuments } from "./corpus.ts"

type Predicate = (document: unknown, source?: string | null) => boolean

const NAMES = Object.keys(spectral).filter(
  (name) =>
    typeof Reflect.get(spectral, name) === "function" && !["extractDraftVersion", "detectDialect"].includes(name),
)

describe.skipIf(!corpusAvailable())("format detection on the corpus", () => {
  it("equals Spectral's on every document and format", () => {
    const documents = corpusDocuments()
    expect(documents.length).toBeGreaterThan(50)
    const mismatches: string[] = []
    let ours = 0
    let theirs = 0
    for (const { name, data } of documents) {
      for (const format of NAMES) {
        const own = Reflect.get(formats, format) as Predicate
        const oracle = Reflect.get(spectral, format) as Predicate
        let start = performance.now()
        const expected = oracle(data, name)
        theirs += performance.now() - start
        start = performance.now()
        const actual = own(data, name)
        ours += performance.now() - start
        if (expected !== actual) mismatches.push(`${name} ${format}: spectral ${expected}, ours ${actual}`)
      }
    }
    console.log(
      `format detection: ${documents.length} documents × ${NAMES.length} formats, ${mismatches.length} mismatches; ` +
        `ours ${ours.toFixed(1)} ms, Spectral ${theirs.toFixed(1)} ms`,
    )
    expect(mismatches).toEqual([])
  }, 120_000)
})
