// The YAML 1.2.2 coverage matrix (`matrix.ts`): every production [1] to [211] has a row, every row is covered by
// examples (tested in `examples.test.ts`) or cases, and every case holds: the data of each document, the error code
// `parse` throws (and `parseDocument` reports), the warnings `parseDocument` reports, the writer's text and its
// round trip.

import { describe, expect, it } from "vite-plus/test"
import { parse, parseDocument, stringify, YamlSyntaxError } from "../../src/index.ts"
import { EXAMPLES } from "./examples.ts"
import { PRODUCTIONS, REQUIREMENTS, type Case, type Row, type WriteCase } from "./matrix.ts"

const ROWS: readonly Row[] = [...PRODUCTIONS, ...REQUIREMENTS]
const EXAMPLE_IDS = new Set(EXAMPLES.map((example) => example.id))

/** The code of the error `parse` throws, or undefined. */
const thrown = (run: () => unknown): string | undefined => {
  try {
    run()
    return undefined
  } catch (error) {
    if (!(error instanceof YamlSyntaxError)) throw error
    return error.code
  }
}

const isWrite = (test: Case | WriteCase): test is WriteCase => "write" in test

const check = (test: Case | WriteCase): void => {
  if (isWrite(test)) {
    const text = stringify(test.write)
    if (test.text !== undefined) expect(text).toBe(test.text)
    expect(parse(text, { maps: test.write instanceof Map })).toEqual("back" in test ? test.back : test.write)
    return
  }
  const options = test.options ?? {}
  if (test.error !== undefined) {
    const all = (options as { all?: boolean }).all ?? true
    expect(thrown(() => parse(test.yaml, { ...options, all }))).toBe(test.error)
    const document = parseDocument(test.yaml, options)
    if (thrown(() => parse(test.yaml, { ...options, all: false })) === test.error) {
      expect(document.errors.map((issue) => issue.code)).toContain(test.error)
    }
    return
  }
  const all = (options as { all?: boolean }).all
  const docs = all === false ? [parse(test.yaml, options)] : parse(test.yaml, { ...options, all: true })
  expect(docs).toEqual(test.docs)
  if (docs.length > 1) return
  const document = parseDocument(test.yaml, options)
  expect(document.errors).toEqual([])
  expect(document.data).toEqual(docs[0] ?? null)
  if (test.warnings !== undefined) expect(document.warnings.map((issue) => issue.code)).toEqual(test.warnings)
}

describe("YAML 1.2.2 coverage matrix", () => {
  it("has a row for each production [1] to [211], in order", () => {
    expect(PRODUCTIONS.map((row) => row.id)).toEqual(Array.from({ length: 211 }, (_, i) => `[${i + 1}]`))
  })

  it("covers every row by examples, cases or checks, and every numbered example by a row", () => {
    const uncovered = ROWS.filter(
      (row) => (row.examples?.length ?? 0) + (row.cases?.length ?? 0) + (row.checks?.length ?? 0) === 0,
    )
    expect(uncovered.map((row) => row.id)).toEqual([])
    const listed = new Set(ROWS.flatMap((row) => row.examples ?? []))
    expect([...listed].filter((id) => !EXAMPLE_IDS.has(id))).toEqual([])
    expect([...EXAMPLE_IDS].filter((id) => !listed.has(id))).toEqual([])
  })

  for (const row of ROWS) {
    if (row.cases === undefined && row.checks === undefined) continue
    it(`${row.id} ${row.requirement} (${row.section})`, () => {
      for (const test of row.cases ?? []) check(test)
      for (const run of row.checks ?? []) run()
    })
  }
})
