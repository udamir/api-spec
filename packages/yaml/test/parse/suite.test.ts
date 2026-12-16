// The YAML test suite through `parse`, `parseDocument` and `stringify`:
// - data: every valid case with `in.json` gives that data, read as plain objects; with `maps: true` every valid case
//   gives the data of its events (`test.event`, read without this parser), collection keys included;
// - errors: every invalid case (`error` file) is a `YamlSyntaxError` of `parse` and an error of `parseDocument`;
// - round trip: `out.yaml` and `emit.yaml` (other texts of the same data) read as the same data, and so does what
//   `stringify` writes for each document.
// Not data in every mode, by the specification: a collection as a key needs `maps: true` (a JS object has string
// keys), and two cases hold a key twice (2JQS: the empty key; X38W: an alias of the first key), which the
// specification's key uniqueness (3.2.1.3) makes a `duplicate-key` error unless `duplicateKeys` is 'first' or 'last'.

import { existsSync } from "node:fs"
import { isDeepStrictEqual } from "node:util"
import { describe, expect, it } from "vite-plus/test"
import { parseDocument, stringify } from "../../src/index.ts"
import { parse } from "../../src/parse/index.ts"
import { YamlSyntaxError } from "../../src/scanner/input/syntax-error.ts"
import { YAML_TEST_SUITE } from "../corpora.ts"
import { dataCases, eventData, jsonStream, runDataCase, type DataCase } from "./suite.ts"

/** Valid cases that hold a key twice (the specification requires unique keys): `duplicate-key` by default. */
const REPEATED_KEY = new Set(["2JQS", "X38W"])

/** Valid cases with a collection as a key: plain objects cannot hold their data. */
const COMPLEX_KEY = new Set([
  "4FJ6",
  "6BFJ",
  "6PBE",
  "9MMW",
  "KK5P",
  "LX3P",
  "M2N8/00",
  "M2N8/01",
  "M5DY",
  "Q9WF",
  "RZP5",
  "SBG9",
  "V9D5",
  "X38W",
  "XW4D",
])

const failures = (cases: readonly DataCase[], test: (c: DataCase) => string | undefined): string[] =>
  cases.flatMap((c) => {
    const failure = test(c)
    return failure === undefined ? [] : [`${c.id} ${failure}`]
  })

const errorCode = (run: () => unknown): string | undefined => {
  try {
    run()
    return undefined
  } catch (error) {
    if (!(error instanceof YamlSyntaxError)) return `crash: ${String(error)}`
    return error.code
  }
}

/** The documents of a text as `maps` reads them, keys repeated allowed. */
const mapsData = (text: string): unknown[] => parse(text, { all: true, maps: true, duplicateKeys: "last" })

describe.skipIf(!existsSync(YAML_TEST_SUITE))("YAML test suite, data", () => {
  const cases = existsSync(YAML_TEST_SUITE) ? dataCases() : []
  const valid = cases.filter((c) => !c.invalid)

  it("has the 402 cases of data-2022-01-17, the latest release", () => {
    expect(valid).toHaveLength(308)
    expect(cases.filter((c) => c.invalid)).toHaveLength(94)
    expect(valid.filter((c) => c.json !== undefined)).toHaveLength(279)
  })

  it("reads every valid case as plain objects but those with collection keys or a key twice", () => {
    const failed = failures(cases, (c) => {
      const result = runDataCase(c)
      if (COMPLEX_KEY.has(c.id)) return result.detail.startsWith("complex-key:") ? undefined : result.detail
      if (REPEATED_KEY.has(c.id)) return result.detail.startsWith("duplicate-key:") ? undefined : result.detail
      return result.passed ? undefined : result.detail
    })
    expect(failed).toEqual([])
  })

  it("reads every valid case with `maps: true` as its events give its data", () => {
    const failed = failures(valid, (c) => {
      const code = errorCode(() => parse(c.text, { all: true, maps: true }))
      if (code !== (REPEATED_KEY.has(c.id) ? "duplicate-key" : undefined)) return `maps: ${code}`
      return isDeepStrictEqual(mapsData(c.text), eventData(c.events)) ? undefined : "not the events' data"
    })
    expect(failed).toEqual([])
  })

  it("reads the repeated keys by `duplicateKeys`", () => {
    for (const id of REPEATED_KEY) {
      const c = cases.find((test) => test.id === id) as DataCase
      expect(parse(c.text, { maps: true, duplicateKeys: "first" })).toBeInstanceOf(Map)
      expect(parseDocument(c.text, { maps: true }).errors.map((issue) => issue.code)).toEqual(["duplicate-key"])
      expect(parseDocument(c.text, { maps: true, duplicateKeys: "last" }).errors).toEqual([])
    }
  })

  it("rejects every invalid case in parse and parseDocument", () => {
    const failed = failures(
      cases.filter((c) => c.invalid),
      (c) => {
        const code = errorCode(() => parse(c.text, { all: true, maps: true }))
        if (code === undefined || code.startsWith("crash")) return `parse: ${code ?? "no error"}`
        return parseDocument(c.text, { maps: true }).errors.length > 0 ? undefined : "parseDocument: no error"
      },
    )
    expect(failed).toEqual([])
  })

  it("reads the first document of every valid case with parseDocument as parse does, without errors", () => {
    const failed = failures(valid, (c) => {
      if (REPEATED_KEY.has(c.id)) return undefined
      const document = parseDocument(c.text, { maps: true })
      const errors = document.errors.filter((issue) => issue.code !== "extra-document")
      if (errors.length > 0) return errors.map((issue) => issue.code).join(", ")
      const [first = null] = mapsData(c.text)
      return isDeepStrictEqual(document.data, first) ? undefined : "data differs"
    })
    expect(failed).toEqual([])
  })

  it("reads out.yaml and emit.yaml as the same data", () => {
    const failed = failures(valid, (c) => {
      const data = mapsData(c.text)
      for (const [name, text] of [
        ["out.yaml", c.out],
        ["emit.yaml", c.emit],
      ] as const) {
        if (text !== undefined && !isDeepStrictEqual(mapsData(text), data)) return name
      }
      return undefined
    })
    expect(failed).toEqual([])
  })

  it("writes every document of every valid case so that it reads back the same", () => {
    const failed = failures(valid, (c) => {
      for (const maps of [true, false]) {
        if (!maps && COMPLEX_KEY.has(c.id)) continue
        for (const document of parse(c.text, { all: true, maps, duplicateKeys: "last" })) {
          const text = stringify(document)
          if (!isDeepStrictEqual(parse(text, { maps }), document)) return `${maps ? "maps" : "objects"}: ${text}`
        }
      }
      return undefined
    })
    expect(failed).toEqual([])
  })
})

describe("in.json streams", () => {
  it("splits concatenated JSON texts", () => {
    expect(jsonStream('{"a": "}"}\n[1, [2]]\n"x\\"y"\n3 null')).toEqual([{ a: "}" }, [1, [2]], 'x"y', 3, null])
    expect(jsonStream("")).toEqual([])
  })
})

describe("the events' data", () => {
  it("types plain scalars by the core schema and keeps tagged content", () => {
    const events = [
      "+STR",
      "+DOC",
      "+MAP",
      "=VAL :a",
      "+SEQ &s",
      "=VAL :0x1F",
      "=VAL :-0",
      "=VAL :.nan",
      "=VAL <!> :12",
      "=VAL <tag:yaml.org,2002:int> '12",
      "=VAL <!x> :1",
      '=VAL "a\\\\b\\nc',
      "=VAL :",
      "-SEQ",
      "=ALI *s",
      "=VAL :-.inf",
      "-MAP",
      "-DOC",
      "-STR",
    ].join("\n")
    const list = [31, 0, Number.NaN, "12", 12, "1", "a\\b\nc", null]
    expect(eventData(events)).toEqual([
      new Map<unknown, unknown>([
        ["a", list],
        [list, -Infinity],
      ]),
    ])
  })
})
