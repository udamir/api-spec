// Text that is not JSON (RFC 8259): every kind of syntax error as a `parser` result at its range, with the data that
// could be read.

import { describe, expect, it } from "vite-plus/test"
import type { JsonPath } from "../../src/core/index.ts"
import { parseTolerantJson } from "../../src/parse/jsonc.ts"

type Found = [message: string, path: JsonPath, start: number, end: number]

const found = (text: string): Found[] =>
  parseTolerantJson(text, null).diagnostics.map((result) => [
    result.message,
    result.path,
    result.range.start.character,
    result.range.end.character,
  ])

describe("parseTolerantJson", () => {
  it("reports each kind of syntax error at its range and in the node it is in", () => {
    const cases: [string, Found[]][] = [
      [
        '{"a": @}',
        [
          ["Invalid JSON: an unexpected character", [], 6, 7],
          ["Invalid JSON: a value is expected", [], 7, 8],
        ],
      ],
      [
        "[1.]",
        [
          ["Invalid JSON: a number ends too early", [0], 1, 3],
          ["Invalid JSON: a number is not written as JSON writes numbers", [0], 1, 3],
        ],
      ],
      [
        "{1: 2}",
        [
          ["Invalid JSON: a member name (a string) is expected", [], 1, 2],
          ["Invalid JSON: a value is expected", [], 5, 6],
        ],
      ],
      ['{"a" 1}', [["Invalid JSON: a colon is expected after the member name", [], 5, 6]]],
      ["[1 2]", [["Invalid JSON: a comma is expected between members or items", [1], 3, 4]]],
      ['{"a": 1', [["Invalid JSON: the object is not closed with `}`", [], 7, 7]]],
      ["[1", [["Invalid JSON: the array is not closed with `]`", [], 2, 2]]],
      ["[1] 2", [["Invalid JSON: text after the end of the value", [], 4, 5]]],
      ["// c\n{}", [["Invalid JSON: comments are not allowed", [], 0, 4]]],
      ['"abc', [["Invalid JSON: a string is not closed", [], 0, 4]]],
      ['"\\u12"', [["Invalid JSON: an invalid `\\u` escape", [], 0, 6]]],
      ['"\\q"', [["Invalid JSON: an invalid escape in a string", [], 0, 4]]],
      ['"a\tb"', [["Invalid JSON: a control character in a string must be escaped", [], 0, 5]]],
      ['{"a": [1, {"b": }]}', [["Invalid JSON: a value is expected", ["a", 1], 16, 17]]],
      ["", [["Invalid JSON: a value is expected", [], 0, 0]]],
    ]
    for (const [text, expected] of cases) expect(found(text), text).toEqual(expected)
  })

  it("keeps the data it could read, a `__proto__` key as an own member", () => {
    expect(parseTolerantJson('{"a": [1, 2,], "b": {"c": true}', null).data).toEqual({ a: [1, 2], b: { c: true } })
    const data = parseTolerantJson('{"__proto__": {"x": 1}, }', null).data as Record<string, unknown>
    expect(Object.keys(data)).toEqual(["__proto__"])
    expect(data["x"]).toBeUndefined()
    expect(parseTolerantJson("", null).data).toBeNull()
  })

  it("reports repeated keys and reads their last value", () => {
    const doc = parseTolerantJson('{"a": {"b": 1, "b": 2}, "c": [{"d": 1, "d": 2}],}', "/a.json")
    expect(doc.data).toEqual({ a: { b: 2 }, c: [{ d: 2 }] })
    expect(doc.diagnostics.map((result) => [result.message, result.path, result.source])).toEqual([
      ['Duplicate key "b": a key may appear once in a mapping, the last value is used', ["a", "b"], "/a.json"],
      ['Duplicate key "d": a key may appear once in a mapping, the last value is used', ["c", 0, "d"], "/a.json"],
      ["Invalid JSON: a member name (a string) is expected", [], "/a.json"],
      ["Invalid JSON: a value is expected", [], "/a.json"],
    ])
    expect(doc.locate(["a", "b"], false)?.range.start.character).toBe(20)
  })

  it("locates what it read: a member left without a value is missing", () => {
    const doc = parseTolerantJson('{"a": [1, {"b": }], "c": "x"', null)
    expect(doc.locate(["a", 1], false)?.range).toEqual({
      start: { line: 0, character: 10 },
      end: { line: 0, character: 17 },
    })
    expect(doc.locate(["a", 1, "b"], false)).toBeUndefined()
    expect(doc.locate(["a", 1, "b"], true)?.range.start.character).toBe(10)
    expect(doc.locate(["c", "x"], false)).toBeUndefined()
    expect(doc.locate(["a", "x"], false)).toBeUndefined()
    expect(doc.locateKey(["c"], false)?.range.start.character).toBe(20)
    expect(doc.locateKey(["a", 0], false)).toBeUndefined()
    const empty = parseTolerantJson("", null)
    expect(empty.locate([], true)).toBeUndefined()
    expect(empty.locate(["a"], true)).toBeUndefined()
    expect(empty.locateKey(["a"], true)).toBeUndefined()
  })

  it("finds `$ref` members, written plainly or escaped", () => {
    expect(parseTolerantJson('{"a": 1,}', null).index.hasRefs).toBe(false)
    expect(parseTolerantJson('{"$ref": 1,}', null).index.hasRefs).toBe(true)
    expect(parseTolerantJson('{"\\u0024ref": 1,}', null).index.hasRefs).toBe(true)
  })
})
