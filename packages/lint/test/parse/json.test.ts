// JSON documents, from RFC 8259 (values, objects, arrays, strings and their escapes, insignificant whitespace) and
// lint's location convention: a node spans from its first to its last character.

import { describe, expect, it } from "vite-plus/test"
import type { JsonPath, Range } from "../../src/core/index.ts"
import { parseJson } from "../../src/parse/index.ts"
import { parseTolerantJson } from "../../src/parse/jsonc.ts"

const r = (line: number, character: number, endLine: number, endCharacter: number): Range => ({
  start: { line, character },
  end: { line: endLine, character: endCharacter },
})

const TEXT =
  '{\n  "info": {"title": "Pets", "tags": ["a", "b"]},\n  "paths": {},\n  "n": -1.5e3,\n  "e\\u0301": true\n}'

const PATHS: readonly JsonPath[] = [
  [],
  ["info"],
  ["info", "title"],
  ["info", "tags"],
  ["info", "tags", 1],
  ["info", "tags", "0"],
  ["paths"],
  ["n"],
  ["é"],
  ["info", "missing", "x"],
  ["info", "tags", 5],
]

describe("parseJson", () => {
  it("reads every JSON value as JSON.parse does", () => {
    const doc = parseJson(TEXT, "/api.json")
    expect(doc.data).toEqual(JSON.parse(TEXT))
    expect(doc.diagnostics).toEqual([])
    expect(doc.index.hasRefs).toBe(false)
    expect(parseJson('{"a": {"$ref": "#/b"}}', null).index.hasRefs).toBe(true)
  })

  it("spans an object or array from its opening to its closing character, a scalar over its token", () => {
    const doc = parseJson(TEXT, "/api.json")
    expect(doc.locate([], false)).toEqual({ source: "/api.json", range: r(0, 0, 5, 1) })
    expect(doc.locate(["info"], false)?.range).toEqual(r(1, 10, 1, 47))
    expect(doc.locate(["info", "title"], false)?.range).toEqual(r(1, 20, 1, 26))
    expect(doc.locate(["info", "tags", 1], false)?.range).toEqual(r(1, 42, 1, 45))
    expect(doc.locate(["paths"], false)?.range).toEqual(r(2, 11, 2, 13))
    expect(doc.locate(["n"], false)?.range).toEqual(r(3, 7, 3, 13))
  })

  it("reads an index as a number or its decimal text, a key as its text", () => {
    const doc = parseJson('{"a": ["x", "y"], "1": 2}', null)
    expect(doc.locate(["a", "1"], false)?.range).toEqual(r(0, 12, 0, 15))
    expect(doc.locate(["a", "01"], false)).toBeUndefined()
    expect(doc.locate(["a", 1.5], false)).toBeUndefined()
    expect(doc.locate(["a", -1], false)).toBeUndefined()
    expect(doc.locate([1], false)?.range).toEqual(r(0, 23, 0, 24))
    expect(doc.locate(["a", 0, "x"], false)).toBeUndefined()
  })

  it("locates a missing member at its closest existing ancestor only when asked", () => {
    const doc = parseJson(TEXT, null)
    expect(doc.locate(["info", "missing", "x"], false)).toBeUndefined()
    expect(doc.locate(["info", "missing", "x"], true)?.range).toEqual(r(1, 10, 1, 47))
  })

  it("gives key ranges with their quotes, none for the root and items", () => {
    const doc = parseJson(TEXT, null)
    expect(doc.locateKey(["info", "title"], false)?.range).toEqual(r(1, 11, 1, 18))
    expect(doc.locateKey(["info", "tags", 0], false)).toBeUndefined()
    expect(doc.locateKey([], false)).toBeUndefined()
    expect(doc.locateKey(["info", "missing"], false)).toBeUndefined()
    expect(doc.locateKey(["info", "missing"], true)?.range).toEqual(r(1, 2, 1, 8))
  })

  it("keeps the last value of a repeated key and reports each repetition as an error at its key", () => {
    const doc = parseJson('{"a": 1, "b": [{"c": 1, "c": 2}], "a": 3}', "/api.json")
    expect(doc.data).toEqual({ a: 3, b: [{ c: 2 }] })
    expect(doc.diagnostics.map((result) => [result.message, result.path, result.range, result.source])).toEqual([
      [
        'Duplicate key "c": a key may appear once in a mapping, the last value is used',
        ["b", 0, "c"],
        r(0, 24, 0, 27),
        "/api.json",
      ],
      [
        'Duplicate key "a": a key may appear once in a mapping, the last value is used',
        ["a"],
        r(0, 34, 0, 37),
        "/api.json",
      ],
    ])
    expect(doc.locate(["a"], false)?.range).toEqual(r(0, 39, 0, 40))
  })

  it("ends lines at \\n, \\r\\n and a lone \\r alike", () => {
    for (const eol of ["\n", "\r\n", "\r"]) {
      const doc = parseJson(`{${eol}"a":${eol}  [1,${eol}2]}`, null)
      expect(doc.locate(["a"], false)?.range).toEqual(r(2, 2, 3, 2))
    }
  })

  it("finds members of large objects and items of large arrays", () => {
    const members = Array.from({ length: 40 }, (_, i) => `"k${i}": ${i}`).join(", ")
    const items = Array.from({ length: 40 }, (_, i) => String(i)).join(",")
    const doc = parseJson(`{${members}, "k3": "last", "list": [${items}]}`, null)
    expect(doc.locate(["k39"], false)).toBeDefined()
    expect(doc.locate(["k3"], false)?.range.start.character).toBeGreaterThan(300)
    expect(doc.locate(["nope"], false)).toBeUndefined()
    expect(doc.locate(["list", 39], false)?.range.end.character).toBe(
      doc.locate(["list"], false)!.range.end.character - 1,
    )
    expect(doc.locate(["list", 40], false)).toBeUndefined()
    expect(doc.locate(["list", 20], false)).toBeDefined()
    expect(parseJson("[1, [2, [3]]]", null).diagnostics).toEqual([])
  })

  it("reads text JSON.parse rejects tolerantly", () => {
    const doc = parseJson('{"a": [1, 2,]}', null)
    expect(doc.data).toEqual({ a: [1, 2] })
    expect(doc.diagnostics.map((result) => result.message)).toEqual(["Invalid JSON: a value is expected"])
  })
})

describe("the tolerant path on valid JSON", () => {
  it("gives the data, ranges and key ranges of the fast path", () => {
    for (const eol of ["\n", "\r\n"]) {
      const text = TEXT.replaceAll("\n", eol)
      const fast = parseJson(text, "/api.json")
      const tolerant = parseTolerantJson(text, "/api.json")
      expect(tolerant.data).toEqual(fast.data)
      for (const path of PATHS) {
        for (const closest of [false, true]) {
          expect(tolerant.locate(path, closest)).toEqual(fast.locate(path, closest))
          expect(tolerant.locateKey(path, closest)).toEqual(fast.locateKey(path, closest))
        }
      }
    }
  })
})
